"""No merge conflict marker is left in the tracked test sources."""

import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
MARKER_PREFIXES = ("<" * 7, ">" * 7)
SEPARATOR = "=" * 7


def _tracked_test_sources():
    listed = subprocess.run(
        ["git", "ls-files", "tests"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.splitlines()
    return [name for name in listed if name.endswith((".py", ".mjs"))]


def _marker_lines(path):
    text = (REPO_ROOT / path).read_text(encoding="utf-8", errors="replace")
    found = []
    for number, line in enumerate(text.splitlines(), start=1):
        if line.startswith(MARKER_PREFIXES) or line.rstrip() == SEPARATOR:
            found.append(f"{path}:{number}: {line[:20]}")
    return found


def test_tracked_test_sources_have_no_conflict_markers():
    sources = _tracked_test_sources()

    offending = [hit for path in sources for hit in _marker_lines(path)]

    assert "tests/js_suite.py" in sources, "tests/js_suite.py is not scanned"
    assert offending == [], f"conflict markers left: {offending}"
