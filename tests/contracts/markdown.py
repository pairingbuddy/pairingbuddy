"""Markdown parsing utilities: a small ATX heading scanner."""

import re

_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")
_HEADING = re.compile(r"^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$")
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

    for number, line in enumerate(content.splitlines(), start=1):
        fence_match = _FENCE.match(line)
        if fence_match:
            marker = fence_match.group(1)
            if fence is None:
                fence = (marker[0], len(marker))
            elif marker[0] == fence[0] and len(marker) >= fence[1]:
                fence = None
            continue
        if fence is not None:
            continue

        heading_match = _HEADING.match(line)
        if not heading_match:
            continue
        text = _CLOSING_HASHES.sub("", heading_match.group(2) or "").strip()
        if text:
            headings.append({"level": len(heading_match.group(1)), "text": text, "line": number})
    return headings
