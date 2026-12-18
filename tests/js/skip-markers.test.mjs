// A test may be disabled for a while inside a task, only to unblock that task; never for good. pb task end refuses while a
// skip, only or xfail marker the task added is still in the code. The rule reads the task's own diff.
import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { addedSkipMarkers } from "../../shared-node/skip-markers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

const diffOf = (file, lines, { removed = [] } = {}) => [
  `diff --git a/${file} b/${file}`,
  `--- a/${file}`,
  `+++ b/${file}`,
  `@@ -10,${removed.length} +10,${lines.length} @@`,
  ...removed.map((line) => `-${line}`),
  ...lines.map((line) => `+${line}`),
].join("\n");

const MARKERS = [
  ["tests/test_x.py", "@pytest.mark.skip(reason='later')"],
  ["tests/test_x.py", "@pytest.mark.skipif(True, reason='x')"],
  ["tests/test_x.py", "@pytest.mark.xfail"],
  ["tests/test_x.py", "    pytest.skip('flaky')"],
  ["tests/test_x.py", "@unittest.skip('x')"],
  ["tests/x.test.mjs", "test.skip('opens', () => {})"],
  ["tests/x.test.mjs", "it.only('opens', () => {})"],
  ["tests/x.test.ts", "  describe.skip('suite', () => {"],
  ["tests/x.test.ts", "xit('opens', () => {})"],
  ["tests/x.test.mjs", "test('opens', { skip: true }, () => {})"],
  ["pkg/x_test.go", "\tt.Skip(\"later\")"],
  ["src/lib.rs", "#[ignore]"],
  ["src/test/XTest.java", "@Disabled"],
];

for (const [file, line] of MARKERS) {
  test(`a task that adds ${line.trim()} to ${file} is caught, with where`, () => {
    const found = addedSkipMarkers(diffOf(file, ["", line]));

    assert.deepEqual(found, [{ file, line: 11, text: line.trim() }]);
  });
}

test("a marker the task only moved, or that was there before it, is not the task's", () => {
  assert.deepEqual(addedSkipMarkers(diffOf("tests/test_x.py", ["@pytest.mark.skip(reason='later')"], { removed: ["@pytest.mark.skip(reason='later')"] })), []);
});

test("docs and data that only mention a marker are not code that skips a test", () => {
  assert.deepEqual(addedSkipMarkers(diffOf("skills/writing-tests/python.md", ["@pytest.mark.skip(reason='x')"])), []);
  assert.deepEqual(addedSkipMarkers(diffOf("tests/fixtures/x.json", ["\"it.skip(\""])), []);
});

// The family: no text pb shows a human or an agent offers skipping a test. pb tdd skip's own refusal ("skip a test of")
// leaves a test for the build's end inside the task, never for good, and is no offer.
const SOURCES = ["cli", "shared-node", "workflows", "agents", "skills", "commands", "hooks", "mod"];
const OFFER = /skip (?:the|this|that|a|failing) tests?\b|mark (?:it|the test) (?:as )?(?:skip|xfail)|disable the test/gi;

test("no text pb shows offers to skip a test", () => {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(?:mjs|js|ts|tsx|md)$/.test(entry.name) && !/\.test\.|fixtures/.test(path)) {
        for (const line of readFileSync(path, "utf8").split("\n").filter((text) => !text.includes('"skip a test of"'))) {
          for (const [phrase] of line.matchAll(OFFER)) found.push(`${relative(ROOT, path)}: ${phrase}`);
        }
      }
    }
  };
  for (const dir of SOURCES) walk(join(ROOT, dir));
  assert.deepEqual(found, []);
});

test("a line that only names a skip in a string or a word is no marker", () => {
  assert.deepEqual(addedSkipMarkers(diffOf("src/x.mjs", ["const why = 'skip this one';", "export const skipped = items.filter(skip);"])), []);
});
