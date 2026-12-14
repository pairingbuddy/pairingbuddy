import json
import os
import subprocess
from pathlib import Path

HOOK_PATH = Path(__file__).parent.parent / "hooks" / "solo-progress.mjs"

# The JS pool is one long test. The run spreads tests over workers (-n auto in pyproject.toml),
# so the pool goes first: it then runs beside the Python tests instead of after them.
JS_POOL_TEST = "tests/test_js_suite.py::test_listed_js_files_pass"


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
    """Run the solo-progress.mjs hook as a subprocess with the given environment."""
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
