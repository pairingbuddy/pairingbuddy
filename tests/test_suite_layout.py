"""The default `uv run pytest` runs tests side by side, with the JS pool started first.

The JS pool is one long test; run last in a serial session, it added its whole time
to the Python tests'.
"""

import tomllib
from pathlib import Path

from tests.conftest import JS_POOL_TEST, js_pool_first, workers_for

REPO_ROOT = Path(__file__).resolve().parent.parent


class _Item:
    def __init__(self, nodeid):
        self.nodeid = nodeid


def test_the_default_run_spreads_tests_over_workers():
    options = tomllib.loads((REPO_ROOT / "pyproject.toml").read_text())["tool"]["pytest"][
        "ini_options"
    ]

    assert "-n auto" in options["addopts"]


def test_the_js_pool_is_moved_to_the_front():
    items = [
        _Item("tests/a_test.py::test_one"),
        _Item(JS_POOL_TEST),
        _Item("tests/z_test.py::test_two"),
    ]

    js_pool_first(items)

    assert [item.nodeid for item in items] == [
        JS_POOL_TEST,
        "tests/a_test.py::test_one",
        "tests/z_test.py::test_two",
    ]


def test_a_run_without_the_js_pool_keeps_its_order():
    items = [_Item("tests/a_test.py::test_one"), _Item("tests/z_test.py::test_two")]

    js_pool_first(items)

    assert [item.nodeid for item in items] == [
        "tests/a_test.py::test_one",
        "tests/z_test.py::test_two",
    ]


def test_the_js_pool_test_named_is_the_real_one():
    assert JS_POOL_TEST == "tests/test_js_suite.py::test_listed_js_files_pass"


class _Config:
    def __init__(self, args):
        self.args = args


def test_a_run_of_named_tests_stays_in_one_process():
    config = _Config(["tests/a_test.py::test_one", "tests/z_test.py::test_two"])

    assert workers_for(config) == 0


def test_a_run_of_whole_files_or_the_suite_uses_every_core():
    assert workers_for(_Config([])) is None
    assert workers_for(_Config(["tests/a_test.py"])) is None
    assert workers_for(_Config(["tests/a_test.py", "tests/z_test.py::test_two"])) is None
