// Markdown parsing utilities: a small ATX heading scanner.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const HEADING = new RegExp(
  "^(?: {0,3}>[ \\t]?)*" + // block quote markers
    "(?:[ \\t]*(?:[-*+]|\\d{1,9}[.)])[ \\t]+)*" + // list item markers
    " {0,3}(#{1,6})(?:[ \\t]+(.*?))?[ \\t]*$",
);
const CLOSING_HASHES = /(?:^|[ \t]+)#+$/;
// \n, \r\n, \r, \v, \f, the separators \x1c-\x1e, \x85, and the line and paragraph separators U+2028 and U+2029.
const LINE_BREAK = new RegExp("\\r\\n|[\\n\\r\\v\\f\\x1c-\\x1e\\x85\\u2028\\u2029]");

// Lines the way a text reader splits them: on \n, \r\n, \r and the other line boundaries, with no empty last line.
function splitLines(content) {
  const lines = content.split(LINE_BREAK);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

// Every ATX heading in document order, as { level, text, line }. Headings inside fenced code blocks are skipped.
export function extractHeadings(content) {
  const headings = [];
  let fence = null; // { char, length } of the open fence
  const lines = splitLines(content);
  let firstBody = 0;
  if (lines.length > 0 && lines[0].trimEnd() === "---") {
    // Skip YAML front matter, as a markdown parser treats it as metadata.
    for (let index = 1; index < lines.length; index += 1) {
      const line = lines[index].trimEnd();
      if (line === "---" || line === "...") {
        firstBody = index + 1;
        break;
      }
    }
  }

  lines.forEach((line, offset) => {
    const number = offset + 1;
    if (number <= firstBody) return;
    if (fence !== null) {
      // A closing fence carries no info string.
      const closing = CLOSING_FENCE.exec(line);
      if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) fence = null;
      return;
    }
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      fence = { char: marker[0], length: marker.length };
      return;
    }

    const headingMatch = HEADING.exec(line);
    if (!headingMatch) return;
    const text = (headingMatch[2] ?? "").replace(CLOSING_HASHES, "").trim();
    if (text) headings.push({ level: headingMatch[1].length, text, line: number });
  });
  return headings;
}
