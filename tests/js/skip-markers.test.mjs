// A test may be disabled for a while inside a task, only to unblock that task; never for good. pb task end refuses while a
// skip, only or xfail marker the task added is still in the code. The rule reads the task's own diff.
import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { addedSkipMarkers, onlyResolvesConflicts, taskOwnStart } from "../../shared-node/skip-markers.mjs";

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

// Live: a mend task's base merge brought in a parse-check fixture, a test file whose template string holds it.todo(...).
// The file's text tells code from strings and comments (shared-node/parse-check.mjs reads it the same way).
const FIXTURE = 'const STRAY = `describe("a", () => {\n  it.todo("b", () => {\n  });\n`;\n// it.skip("c")\n';

test("a marker inside a template string or a comment of the file is no marker", () => {
  const diff = diffOf("tests/x.test.mjs", FIXTURE.split("\n").slice(0, 5));

  assert.deepEqual(addedSkipMarkers(diff, () => `${"\n".repeat(9)}${FIXTURE}`), []);
});

test("a real it.todo in the file is still caught", () => {
  const diff = diffOf("tests/x.test.mjs", ["it.todo('b');"]);

  assert.deepEqual(addedSkipMarkers(diff, () => `${"\n".repeat(9)}it.todo('b');\n`), [{ file: "tests/x.test.mjs", line: 10, text: "it.todo('b');" }]);
});

// What a task added is its own change against the base as it stands now. Live: a one-line Mend's safety net reviewed the
// whole unit, base merges included. A base merged in mid-task is taken out of the task's start (start merged with the
// base), so neither what the base brought in nor an earlier task's lines are the task's. Each commit is a set of lines.
test("a base merged in the middle of a task: its own change is only its own lines", () => {
  const commits = { fork: ["a"], start: ["a", "earlier task"], baseTip: ["a", "base"], HEAD: ["a", "earlier task", "own 1", "base", "own 2"], "start+baseTip": ["a", "earlier task", "base"] };
  const isAncestor = (sha, of) => sha === "fork" && of === "start";
  const mergeTree = (a, b) => `${a}+${b}`;
  const own = (from) => commits.HEAD.filter((line) => !commits[from].includes(line));

  assert.deepEqual(own(taskOwnStart("start", "baseTip", isAncestor, mergeTree)), ["own 1", "own 2"], "a base merge: the base's lines are not the task's");
  assert.equal(taskOwnStart("start", "fork", isAncestor, mergeTree), "start", "no base merge: the task's own start");
  assert.equal(taskOwnStart("start", "baseTip", isAncestor, () => null), "baseTip", "git could not merge: the base, past which every own line still is");
  assert.equal(taskOwnStart("start", null, isAncestor, mergeTree), "start");
  assert.equal(taskOwnStart(null, "baseTip", isAncestor, mergeTree), null, "a task that committed nothing added nothing");
});

// A change that only resolves conflicts pb's own base merge left (marker lines dropped, one or both sides kept, nothing new)
// is checked by pb itself, so the config_change check asks the human nothing about it (live, T12a: a Mend that only
// deleted CHANGELOG.md's three marker lines asked "Confirm the change?").
const resolution = (removed, added = []) => [
  "diff --git a/CHANGELOG.md b/CHANGELOG.md",
  "--- a/CHANGELOG.md",
  "+++ b/CHANGELOG.md",
  ...removed.map(([at, line]) => `@@ -${at} +${at - 1},0 @@\n-${line}`),
  ...added.map((line) => `@@ -20,0 +20 @@\n+${line}`),
].join("\n");

test("a mend that only drops the marker lines, or one side with them, is pb's own to check", () => {
  assert.equal(onlyResolvesConflicts(resolution([[3, "<<<<<<< HEAD"], [5, "======="], [7, ">>>>>>> origin/main"]])), true);
  assert.equal(onlyResolvesConflicts(resolution([[3, "<<<<<<< HEAD"], [4, "- ours"], [5, "======="], [7, ">>>>>>> origin/main"]])), true);
});

test("a mend that also adds a line, or drops one outside a conflict, still asks", () => {
  const markers = [[3, "<<<<<<< HEAD"], [5, "======="], [7, ">>>>>>> origin/main"]];
  assert.equal(onlyResolvesConflicts(resolution(markers, ["- something new"])), false);
  assert.equal(onlyResolvesConflicts(resolution([[1, "# Changelog"], ...markers])), false);
  assert.equal(onlyResolvesConflicts(""), false);
  assert.equal(onlyResolvesConflicts("diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ"), false);
});
