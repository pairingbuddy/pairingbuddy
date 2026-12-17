import pytest


def test_architecture_md_has_no_marker_lines():
    pytest.fail(
        "not implemented: ARCHITECTURE.md has no line starting with <<<<<<< , "
        "exactly =======, or starting with >>>>>>> "
    )
