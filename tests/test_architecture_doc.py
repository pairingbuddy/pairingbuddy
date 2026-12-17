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
