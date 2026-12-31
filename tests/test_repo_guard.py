"""A suite run never leaves new files in the repo checkout.

Tests that run a script or pb work in a temp folder; a file one leaves behind (an ignored one
too) can break a test that compares snapshots of the checkout. pb's own state folder is never
the project's files: pb writes its run records there while it runs the suite.
"""

import subprocess

from tests.conftest import leaked_files, untracked_files


def _git_repo(path):
    subprocess.run(["git", "init", "-q", str(path)], check=True)
    (path / ".gitignore").write_text(".pairingbuddy/\n__pycache__/\nbuild/\n")
    (path / "kept.txt").write_text("kept\n")
    subprocess.run(["git", "-C", str(path), "add", "."], check=True)
    return path


def test_lists_untracked_and_ignored_files_but_not_tracked_ones(tmp_path):
    repo = _git_repo(tmp_path)
    (repo / "build").mkdir()
    (repo / "build" / "orders.json").write_text("{}")
    (repo / "stray.txt").write_text("x")

    assert untracked_files(repo) == {"build/orders.json", "stray.txt"}


def test_leaves_out_what_pb_writes_in_its_state_folder_ignored_or_not(tmp_path):
    repo = _git_repo(tmp_path)
    subprocess.run(["git", "-C", str(repo), "rm", "-q", "--cached", ".gitignore"], check=True)
    (repo / ".gitignore").unlink()
    for path in ["run/jobs/full.wait-1", "run/task/artifacts/red.json", "reports/plan.html"]:
        (repo / ".pairingbuddy" / path).parent.mkdir(parents=True, exist_ok=True)
        (repo / ".pairingbuddy" / path).write_text("{}")
    (repo / "orders.txt").write_text("x")

    assert untracked_files(repo) == {"orders.txt"}


def test_leaves_out_caches_that_any_python_or_node_run_writes(tmp_path):
    repo = _git_repo(tmp_path)
    for cache in ["__pycache__", ".pytest_cache", ".ruff_cache", "node_modules", ".venv"]:
        (repo / "pkg" / cache).mkdir(parents=True)
        (repo / "pkg" / cache / "file").write_text("x")

    assert untracked_files(repo) == set()


def test_a_file_that_was_there_before_the_run_is_not_a_leak():
    before = {"stray.txt"}
    after = {"stray.txt", "orders.txt"}

    assert leaked_files(before, after) == ["orders.txt"]
