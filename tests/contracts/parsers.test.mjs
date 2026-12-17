import { test } from "node:test";
import assert from "node:assert/strict";

import {
  extractFileReferences,
  extractMarkdownLinks,
  extractSkillReferences,
  findBareReferences,
  removeCodeBlocks,
} from "./parsers.mjs";

test("removeCodeBlocks removes fenced code blocks", () => {
  const content = `
Some text before.

\`\`\`python
code inside
\`\`\`

Some text after.
`;

  const result = removeCodeBlocks(content);

  assert.ok(!result.includes("code inside"));
  assert.ok(result.includes("Some text before"));
  assert.ok(result.includes("Some text after"));
});

test("removeCodeBlocks removes indented code blocks", () => {
  const content = `
Some text.

    indented code block
    more indented code

Back to normal.
`;

  const result = removeCodeBlocks(content);

  assert.ok(!result.includes("indented code block"));
  assert.ok(result.includes("Some text"));
  assert.ok(result.includes("Back to normal"));
});

test("removeCodeBlocks preserves non-code content", () => {
  const content = "Just regular text with no code blocks.";

  assert.equal(removeCodeBlocks(content), content);
});

test("extractMarkdownLinks extracts a simple link", () => {
  const links = extractMarkdownLinks("See [foo](path/to/foo.md) for details.");

  assert.deepEqual(links, [["foo", "path/to/foo.md"]]);
});

test("extractMarkdownLinks extracts multiple links", () => {
  const links = extractMarkdownLinks("Read [a](a.md) and [b](b.md).");

  assert.deepEqual(links, [
    ["a", "a.md"],
    ["b", "b.md"],
  ]);
});

test("extractMarkdownLinks extracts url links", () => {
  const links = extractMarkdownLinks("Visit [example](https://example.com).");

  assert.deepEqual(links, [["example", "https://example.com"]]);
});

test("extractMarkdownLinks handles empty text", () => {
  const links = extractMarkdownLinks("Link with [](empty.md) empty text.");

  assert.deepEqual(links, [["", "empty.md"]]);
});

test("extractFileReferences extracts local file paths", () => {
  const refs = extractFileReferences("Read [phase-red](modules/phase-red.md).");

  assert.deepEqual(refs, ["modules/phase-red.md"]);
});

test("extractFileReferences excludes urls", () => {
  assert.deepEqual(extractFileReferences("See [docs](https://example.com/docs)."), []);
});

test("extractFileReferences excludes anchor links", () => {
  assert.deepEqual(extractFileReferences("Jump to [section](#my-section)."), []);
});

test("extractFileReferences excludes absolute paths", () => {
  assert.deepEqual(extractFileReferences("See [root](/absolute/path.md)."), []);
});

test("extractFileReferences returns sorted unique paths", () => {
  const content = `
[z](z.md)
[a](a.md)
[z](z.md)
`;

  assert.deepEqual(extractFileReferences(content), ["a.md", "z.md"]);
});

test("findBareReferences finds bare backtick paths", () => {
  const refs = findBareReferences("Check `modules/foo.md` for details.");

  assert.ok(refs.includes("`modules/foo.md`"));
});

test("findBareReferences finds bare urls", () => {
  const refs = findBareReferences("See https://example.com for info.");

  assert.ok(refs.includes("https://example.com"));
});

test("findBareReferences finds read without link", () => {
  const refs = findBareReferences("Read modules/phase-red.md for details.");

  assert.ok(refs.includes("Read modules/phase-red.md"));
});

test("findBareReferences ignores backtick paths without directory", () => {
  assert.deepEqual(findBareReferences("Use `filename.md` directly."), []);
});

test("findBareReferences ignores content in code blocks", () => {
  const content = `
\`\`\`
Read modules/in-code-block.md
\`modules/also-in-code.md\`
\`\`\`
`;

  assert.deepEqual(findBareReferences(content), []);
});

test("findBareReferences ignores urls in markdown links", () => {
  assert.deepEqual(findBareReferences("Visit [example](https://example.com)."), []);
});

test("findBareReferences ignores paths in markdown links", () => {
  const refs = findBareReferences("Read [phase-red](modules/phase-red.md).");

  // The path inside the markdown link is not flagged.
  assert.ok(!refs.includes("`modules/phase-red.md`"));
});

test("findBareReferences accepts read with a markdown link", () => {
  const refs = findBareReferences("Read [phase-red](modules/phase-red.md) for details.");

  assert.deepEqual(refs, []);
});

test("extractSkillReferences extracts a skill reference", () => {
  const refs = extractSkillReferences("Use @pairingbuddy:coding for this.");

  assert.deepEqual(refs, [["pairingbuddy", "coding"]]);
});

test("extractSkillReferences extracts multiple references", () => {
  const content = `
Follow @pairingbuddy:writing-tests.
Then use @external-plugin:some-skill.
`;

  const refs = extractSkillReferences(content);

  assert.deepEqual(refs, [
    ["pairingbuddy", "writing-tests"],
    ["external-plugin", "some-skill"],
  ]);
});

test("extractSkillReferences extracts a reference with hyphens", () => {
  const refs = extractSkillReferences("Use @my-plugin:my-skill-name for details.");

  assert.deepEqual(refs, [["my-plugin", "my-skill-name"]]);
});

test("extractSkillReferences ignores email addresses", () => {
  // An email does not match the @plugin:skill pattern.
  assert.deepEqual(extractSkillReferences("Contact user@example.com for help."), []);
});

test("extractSkillReferences returns empty for no references", () => {
  assert.deepEqual(extractSkillReferences("No skill references here."), []);
});
