"""Markdown parsing utilities: a small ATX heading scanner."""

import re

_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")
_CLOSING_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})[ \t]*$")
_HEADING = re.compile(
    r"^(?: {0,3}>[ \t]?)*"  # block quote markers
    r"(?:[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)*"  # list item markers
    r" {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$"
)
_CLOSING_HASHES = re.compile(r"(?:^|[ \t]+)#+$")


def extract_headings(content: str) -> list[dict]:
    """Extract all ATX headings from markdown content in document order.

    Headings inside fenced code blocks are skipped.

    Returns:
        List of dicts with 'level' (int), 'text' (str), and 'line' (int) keys.
        Example: [{'level': 2, 'text': 'Workflow Rules', 'line': 5}, ...]
    """
    headings = []
    fence = None  # (char, length) of the open fence
    lines = content.splitlines()
    first_body = 0
    if lines and lines[0].rstrip() == "---":
        # Skip YAML front matter, as a markdown parser treats it as metadata.
        for index, line in enumerate(lines[1:], start=1):
            if line.rstrip() in ("---", "..."):
                first_body = index + 1
                break

    for number, line in enumerate(lines, start=1):
        if number <= first_body:
            continue
        if fence is not None:
            # A closing fence carries no info string.
            closing = _CLOSING_FENCE.match(line)
            if closing and closing.group(1)[0] == fence[0] and len(closing.group(1)) >= fence[1]:
                fence = None
            continue
        fence_match = _FENCE.match(line)
        if fence_match:
            marker = fence_match.group(1)
            fence = (marker[0], len(marker))
            continue

        heading_match = _HEADING.match(line)
        if not heading_match:
            continue
        text = _CLOSING_HASHES.sub("", heading_match.group(2) or "").strip()
        if text:
            headings.append({"level": len(heading_match.group(1)), "text": text, "line": number})
    return headings
