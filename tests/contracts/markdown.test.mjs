import { test } from "node:test";
import assert from "node:assert/strict";

import { extractHeadings } from "./markdown.mjs";

test("extractHeadings returns level, text and line in document order", () => {
  const content = "# Title\n\ntext\n\n## Workflow Rules\n### Detail\n";

  const result = extractHeadings(content);

  assert.deepEqual(result, [
    { level: 1, text: "Title", line: 1 },
    { level: 2, text: "Workflow Rules", line: 5 },
    { level: 3, text: "Detail", line: 6 },
  ]);
});

test("extractHeadings skips headings inside fenced code blocks", () => {
  const content = "## Real\n```bash\n# comment\n## not a heading\n```\n~~~\n## also not\n~~~\n## After\n";

  const result = extractHeadings(content);

  assert.deepEqual(result.map((h) => h.text), ["Real", "After"]);
});

test("extractHeadings ignores hashes without a space and beyond level six", () => {
  const content = "#nospace\n####### seven\n## Ok\n";

  const result = extractHeadings(content);

  assert.deepEqual(result.map((h) => h.text), ["Ok"]);
});

test("extractHeadings strips closing hashes and surrounding space", () => {
  const content = "## Closed ##  \n";

  const result = extractHeadings(content);

  assert.deepEqual(result, [{ level: 2, text: "Closed", line: 1 }]);
});
