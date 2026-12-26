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
    in_conflict = False
    for number, line in enumerate(text.splitlines(), start=1):
        if line.startswith(MARKER_PREFIXES[0]):
            in_conflict = True
            hit = True
        elif line.startswith(MARKER_PREFIXES[1]):
            in_conflict = False
            hit = True
        else:
            # A bare separator counts only inside a conflict block (an RST underline is fine).
            hit = in_conflict and line.rstrip() == SEPARATOR
        if hit:
            found.append(f"{path}:{number}: {line[:20]}")
    return found


def test_repo_files_have_no_conflict_markers():
    sources = _repo_files()

    offending = [hit for path in sources for hit in _marker_lines(path)]

    assert "tests/js_suite.py" in sources, "tests/js_suite.py is not scanned"
    assert "workflows/design-build.js" in sources, "workflows/design-build.js is not scanned"
    assert offending == [], f"conflict markers left: {offending}"
