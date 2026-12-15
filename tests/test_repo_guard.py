"""A suite run never leaves new files in the repo checkout.

Tests that run a script or pb work in a temp folder; a file one leaves behind (an ignored
`.pairingbuddy/` one too) can break a test that compares snapshots of the checkout.
"""

import subprocess

from tests.conftest import leaked_files, untracked_files


def _git_repo(path):
    subprocess.run(["git", "init", "-q", str(path)], check=True)
    (path / ".gitignore").write_text(".pairingbuddy/\n__pycache__/\n")
    (path / "kept.txt").write_text("kept\n")
    subprocess.run(["git", "-C", str(path), "add", "."], check=True)
    return path


def test_lists_untracked_and_ignored_files_but_not_tracked_ones(tmp_path):
    repo = _git_repo(tmp_path)
    (repo / ".pairingbuddy").mkdir()
    (repo / ".pairingbuddy" / ".solo-spinner-index").write_text("1")
    (repo / "stray.txt").write_text("x")

    assert untracked_files(repo) == {".pairingbuddy/.solo-spinner-index", "stray.txt"}


def test_leaves_out_caches_that_any_python_or_node_run_writes(tmp_path):
    repo = _git_repo(tmp_path)
    for cache in ["__pycache__", ".pytest_cache", ".ruff_cache", "node_modules", ".venv"]:
        (repo / "pkg" / cache).mkdir(parents=True)
        (repo / "pkg" / cache / "file").write_text("x")

    assert untracked_files(repo) == set()


def test_a_file_that_was_there_before_the_run_is_not_a_leak():
    before = {"stray.txt"}
    after = {"stray.txt", ".pairingbuddy/.solo-spinner-index"}

    assert leaked_files(before, after) == [".pairingbuddy/.solo-spinner-index"]
