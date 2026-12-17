"""The default `uv run pytest` runs tests side by side."""

import tomllib
from pathlib import Path

from tests.conftest import workers_for

REPO_ROOT = Path(__file__).resolve().parent.parent


def test_the_default_run_spreads_tests_over_workers():
    options = tomllib.loads((REPO_ROOT / "pyproject.toml").read_text())["tool"]["pytest"][
        "ini_options"
    ]

    assert "-n auto" in options["addopts"]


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
