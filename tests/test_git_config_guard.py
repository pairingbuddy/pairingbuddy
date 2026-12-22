"""A suite run never writes the git config of the repo it runs in.

Every worktree of the repo shares one config, so a test that sets user.name or commit.gpgsign
there changes who signs every later commit. Tests build their own temp repos; a repo-local git
variable such as GIT_DIR, inherited from the shell that started the run (a git hook, say),
would point their `git config` calls back at the real repo instead.
"""

import os
import subprocess
import sys

from tests.conftest import REPO_ROOT, changed_git_config, repo_git_config


def _git(repo, *args):
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True)


def _repo(path):
    path.mkdir()
    _git(path, "init", "-q")
    return path


def test_a_temp_repo_setup_under_an_inherited_git_dir_leaves_the_outer_repo_config_alone(tmp_path):
    outer = _repo(tmp_path / "outer")
    inner = tmp_path / "inner"
    before = repo_git_config(outer)
    # What any test's temp-repo helper does, in a process that loaded the suite's conftest.
    script = (
        "import subprocess, sys, tests.conftest\n"
        "inner = sys.argv[1]\n"
        "subprocess.run(['git', 'init', '-q', inner], check=True)\n"
        "subprocess.run(['git', 'config', 'user.name', 'Test'], cwd=inner, check=True)\n"
    )
    env = {**os.environ, "GIT_DIR": str(outer / ".git")}

    subprocess.run([sys.executable, "-c", script, str(inner)], cwd=REPO_ROOT, env=env, check=True)

    assert changed_git_config(before, repo_git_config(outer)) == []
    assert "user.name=Test" in repo_git_config(inner)


def test_a_config_write_in_the_repo_shows_as_a_change(tmp_path):
    repo = _repo(tmp_path / "repo")
    before = repo_git_config(repo)

    _git(repo, "config", "user.name", "Test")
    _git(repo, "config", "commit.gpgsign", "false")
    changes = changed_git_config(before, repo_git_config(repo))

    assert changes == ["commit.gpgsign=false", "user.name=Test"]


def test_branch_tracking_written_by_other_sessions_is_not_a_change(tmp_path):
    repo = _repo(tmp_path / "repo")
    before = repo_git_config(repo)

    _git(repo, "config", "branch.topic.remote", "origin")

    assert changed_git_config(before, repo_git_config(repo)) == []
