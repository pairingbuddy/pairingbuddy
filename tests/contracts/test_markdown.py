"""Tests for the markdown heading extractor."""

from tests.contracts.markdown import extract_headings


class TestExtractHeadings:
    def test_returns_level_text_and_line_in_document_order(self):
        content = "# Title\n\ntext\n\n## Workflow Rules\n### Detail\n"

        result = extract_headings(content)

        assert result == [
            {"level": 1, "text": "Title", "line": 1},
            {"level": 2, "text": "Workflow Rules", "line": 5},
            {"level": 3, "text": "Detail", "line": 6},
        ]

    def test_skips_headings_inside_fenced_code_blocks(self):
        content = (
            "## Real\n```bash\n# comment\n## not a heading\n```\n~~~\n## also not\n~~~\n## After\n"
        )

        result = extract_headings(content)

        assert [h["text"] for h in result] == ["Real", "After"]

    def test_ignores_hashes_without_a_space_and_beyond_level_six(self):
        content = "#nospace\n####### seven\n## Ok\n"

        result = extract_headings(content)

        assert [h["text"] for h in result] == ["Ok"]

    def test_strips_closing_hashes_and_surrounding_space(self):
        content = "## Closed ##  \n"

        result = extract_headings(content)

        assert result == [{"level": 2, "text": "Closed", "line": 1}]
