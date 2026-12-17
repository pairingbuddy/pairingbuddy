from pathlib import Path

ARCHITECTURE_MD = Path(__file__).resolve().parent.parent / "ARCHITECTURE.md"


def test_architecture_md_has_no_marker_lines():
    lines = ARCHITECTURE_MD.read_text(encoding="utf-8").splitlines()

    marker_lines = [
        f"{number}: {line}"
        for number, line in enumerate(lines, start=1)
        if line.startswith("<<<<<<<") or line == "=======" or line.startswith(">>>>>>>")
    ]

    assert marker_lines == [], f"conflict marker lines left in ARCHITECTURE.md: {marker_lines}"


ROOT = ARCHITECTURE_MD.parent
TOP_LEVEL_DOCS = [
    ROOT / name for name in ("CHANGELOG.md", "CLAUDE.md", "CONTRIBUTING.md", "README.md")
] + sorted((ROOT / "contracts").glob("*.yaml"))


def test_top_level_docs_have_no_marker_lines():
    left_over = [
        f"{path.relative_to(ROOT)}:{number}: {line}"
        for path in TOP_LEVEL_DOCS
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1)
        if line.startswith("<<<<<<<") or line == "=======" or line.startswith(">>>>>>>")
    ]

    assert left_over == [], f"conflict marker lines left in top-level docs: {left_over}"
