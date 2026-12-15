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

# Caches any Python or Node run writes; every other new file in the checkout is a leak.
CACHES = ["__pycache__", ".pytest_cache", ".ruff_cache", "node_modules", ".venv"]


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


def untracked_files(root):
    """Every file under root that git does not track, ignored ones too, caches left out."""
    excludes = [f":(exclude,glob)**/{cache}/**" for cache in CACHES]
    out = subprocess.run(
        ["git", "ls-files", "--others", "-z", "--", ".", *excludes],
        capture_output=True,
        text=True,
        cwd=root,
        check=True,
    ).stdout
    return {path for path in out.split("\0") if path}


def leaked_files(before, after):
    return sorted(after - before)


def is_controller(config):
    return not hasattr(config, "workerinput")


def pytest_sessionstart(session):
    if is_controller(session.config):
        session.config._files_before_run = untracked_files(REPO_ROOT)


def pytest_sessionfinish(session):
    before = getattr(session.config, "_files_before_run", None)
    if before is None:
        return
    leaks = leaked_files(before, untracked_files(REPO_ROOT))
    if leaks:
        reporter = session.config.pluginmanager.get_plugin("terminalreporter")
        if reporter:
            reporter.ensure_newline()
            reporter.write_line(
                "The run left new files in the repo checkout; give the test that wrote them "
                "a temp working folder:",
                red=True,
            )
            for path in leaks:
                reporter.write_line(f"  {path}", red=True)
        session.exitstatus = pytest.ExitCode.TESTS_FAILED
