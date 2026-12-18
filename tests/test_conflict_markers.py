"""No merge conflict marker is left in any file of the repository."""

import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
MARKER_PREFIXES = ("<" * 7, ">" * 7)
SEPARATOR = "=" * 7


def _repo_files():
    """Tracked files plus untracked ones that are not ignored (a merge may add unstaged files)."""
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split("\0")
    return [name for name in listed if name and (REPO_ROOT / name).is_file()]


def _marker_lines(path):
    text = (REPO_ROOT / path).read_text(encoding="utf-8", errors="replace")
    found = []
    for number, line in enumerate(text.splitlines(), start=1):
        if line.startswith(MARKER_PREFIXES) or line.rstrip() == SEPARATOR:
            found.append(f"{path}:{number}: {line[:20]}")
    return found


def test_repo_files_have_no_conflict_markers():
    sources = _repo_files()

    offending = [hit for path in sources for hit in _marker_lines(path)]

    assert "tests/js_suite.py" in sources, "tests/js_suite.py is not scanned"
    assert "workflows/design-ux.js" in sources, "workflows/design-ux.js is not scanned"
    assert offending == [], f"conflict markers left: {offending}"
