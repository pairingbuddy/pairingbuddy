import json
import os
import subprocess
import tempfile
from pathlib import Path

import pytest

HOOK_PATH = Path(__file__).parent.parent / "hooks" / "solo-progress.mjs"

# The JS pool is one long test. The run spreads tests over workers (-n auto in pyproject.toml),
# so the pool goes first: it then runs beside the Python tests instead of after them.
JS_POOL_TEST = "tests/test_js_suite.py::test_listed_js_files_pass"

REPO_ROOT = Path(__file__).resolve().parent.parent

# Caches any Python or Node run writes; every other new file in the checkout, pb's own state
# left out, is a leak.
CACHES = ["__pycache__", ".pytest_cache", ".ruff_cache", "node_modules", ".venv"]


def drop_repo_local_git_vars(environ):
    """Remove the variables that point git at a repo (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and
    the rest git itself lists). Inherited from a git hook or a rebase --exec, they would send every
    temp-repo `git config` in the suite to the real repo, whose config all worktrees share."""
    names = subprocess.run(
        ["git", "rev-parse", "--local-env-vars"], capture_output=True, text=True, check=True
    )
    for name in names.stdout.split():
        environ.pop(name, None)


# Before any test or worker starts: every git call of the suite, the JS pool's too, inherits this.
drop_repo_local_git_vars(os.environ)


def js_pool_first(items):
    pool = [item for item in items if item.nodeid == JS_POOL_TEST]
    rest = [item for item in items if item.nodeid != JS_POOL_TEST]
    items[:] = pool + rest


def pytest_collection_modifyitems(items):
    js_pool_first(items)


def run_hook(
    env_vars: dict,
    stdin_payload: dict | None = None,
    cwd: str | None = None,
) -> subprocess.CompletedProcess:
    """Run the solo-progress.mjs hook as a subprocess with the given environment.

    With no cwd it runs in a fresh temp folder, never the repo checkout."""
    if cwd is None:
        with tempfile.TemporaryDirectory() as tmpdir:
            return run_hook(env_vars, stdin_payload, tmpdir)
    if stdin_payload is None:
        stdin_payload = {"tool_name": "Write", "tool_input": {"path": "some/file.py"}}

    env = os.environ.copy()
    env.pop("PAIRINGBUDDY_SOLO", None)
    env.update(env_vars)

    return subprocess.run(
        ["node", str(HOOK_PATH)],
        input=json.dumps(stdin_payload),
        capture_output=True,
        text=True,
        env=env,
        cwd=cwd,
    )


def workers_for(config):
    """0 (one process) when the run names only single tests, as pb's step runs do: starting a
    worker per core costs more than the tests. None leaves -n auto to use every core."""
    args = list(config.args)
    if args and all("::" in arg for arg in args):
        return 0
    return None


def pytest_xdist_auto_num_workers(config):
    return workers_for(config)


# pb's one definition of its own files (isStatePath), which every tree check of pb's uses too.
OUTSIDE_PB_STATE = (
    'import { isStatePath } from "./shared-node/checkpoint.mjs"; let s = "";'
    ' process.stdin.on("data", (d) => (s += d)).on("end", () =>'
    ' process.stdout.write(s.split("\\0").filter((p) => p && !isStatePath(p)).join("\\0")));'
)


def outside_pb_state(paths):
    """The paths that are not pb's own state: pb writes its run records there while it runs
    the suite, so they are never the project's files, whether or not git ignores them."""
    out = subprocess.run(
        ["node", "--input-type=module", "-e", OUTSIDE_PB_STATE],
        input="\0".join(paths),
        capture_output=True,
        text=True,
        cwd=REPO_ROOT,
        check=True,
    ).stdout
    return {path for path in out.split("\0") if path}


def untracked_files(root):
    """Every file under root that git does not track, ignored ones too, caches and pb's own
    state left out."""
    excludes = [f":(exclude,glob)**/{cache}/**" for cache in CACHES]
    out = subprocess.run(
        ["git", "ls-files", "--others", "-z", "--", ".", *excludes],
        capture_output=True,
        text=True,
        cwd=root,
        check=True,
    ).stdout
    return outside_pb_state([path for path in out.split("\0") if path])


def leaked_files(before, after):
    return sorted(after - before)


def repo_git_config(root):
    """The entries of the config git writes for the repo at root (`git config --local`)."""
    out = subprocess.run(
        ["git", "config", "--local", "--list"],
        capture_output=True,
        text=True,
        cwd=root,
        check=True,
    ).stdout
    return set(out.splitlines())


def changed_git_config(before, after):
    """Entries added, changed or removed between two reads. Branch tracking is left out: other
    sessions sharing the repo push and track branches while the suite runs."""
    return sorted(entry for entry in before ^ after if not entry.startswith("branch."))


def is_controller(config):
    return not hasattr(config, "workerinput")


def pytest_sessionstart(session):
    if is_controller(session.config):
        session.config._files_before_run = untracked_files(REPO_ROOT)
        session.config._git_config_before_run = repo_git_config(REPO_ROOT)


def _fail_session(session, message, items):
    reporter = session.config.pluginmanager.get_plugin("terminalreporter")
    if reporter:
        reporter.ensure_newline()
        reporter.write_line(message, red=True)
        for item in items:
            reporter.write_line(f"  {item}", red=True)
    session.exitstatus = pytest.ExitCode.TESTS_FAILED


def pytest_sessionfinish(session):
    before = getattr(session.config, "_files_before_run", None)
    if before is None:
        return
    leaks = leaked_files(before, untracked_files(REPO_ROOT))
    if leaks:
        _fail_session(
            session,
            "The run left new files in the repo checkout; give the test that wrote them "
            "a temp working folder:",
            leaks,
        )
    changes = changed_git_config(session.config._git_config_before_run, repo_git_config(REPO_ROOT))
    if changes:
        _fail_session(
            session,
            "The run changed the repo's own git config, which every worktree shares; "
            "point the test that wrote it at its temp repo:",
            changes,
        )
