// A task can change tests that were there before it: a rework from the human's answer ("update the two older tests to
// expect worktree_root"), a bug fix whose older test pinned the bug. pb's own build, Rework 1 in T11w (2026-12-08): the
// placeholders step could list only tests it created, so the two older tests were no test of the task; RED for another
// test rewrote them, and pb refused it three times for breaking tests that were not the task's. These are the pieces pb
// reads such tests with: which older test a test case names, whether a file declares a test, and a test's own lines.
import { test } from "node:test";
import assert from "node:assert/strict";

import { declaresTest, testBlockOf } from "../../shared-node/test-names.mjs";
import { existingTestsOfCases, resolveTestName } from "../../shared-node/existing-tests.mjs";
import { applyRenames } from "../../shared-node/test-renames.mjs";

const BOOTSTRAP = [
  'import { test } from "node:test";',
  "",
  'test("first-use-writes-d21-defaults", () => {',
  "  assert.deepEqual(read(), DEFAULTS);",
  "});",
  "",
  'test("first-use-writes-d21-defaults-later", () => {',
  "  assert.ok(true);",
  "});",
  "",
  'test("no-second-defaults-table", () => {',
  '  assert.fail("placeholder: not implemented");',
  "});",
  "",
].join("\n");

const PY = ["import pytest", "", "def test_old_rule():", "    assert rule() == 1", "", "def test_other():", "    assert True", ""].join("\n");

test("a file declares a test only by its own header, not by a longer name that starts with it or a mention", () => {
  assert.equal(declaresTest(BOOTSTRAP, "first-use-writes-d21-defaults"), true);
  assert.equal(declaresTest(BOOTSTRAP, "first-use-writes"), false);
  assert.equal(declaresTest("// see first-use-writes-d21-defaults\n", "first-use-writes-d21-defaults"), false);
  assert.equal(declaresTest(PY, "test_old_rule"), true);
  assert.equal(declaresTest(PY, "old_rule"), false);
});

test("a test's own lines run from its header to the next test", () => {
  assert.equal(testBlockOf(BOOTSTRAP, "first-use-writes-d21-defaults"), 'test("first-use-writes-d21-defaults", () => {\n  assert.deepEqual(read(), DEFAULTS);\n});\n');
  assert.equal(testBlockOf(PY, "test_old_rule"), "def test_old_rule():\n    assert rule() == 1\n");
  assert.equal(testBlockOf(BOOTSTRAP, "gone"), null);
});

// Before the task: no placeholder yet.
const BOOTSTRAP_AT_BASE = BOOTSTRAP.replace(/test\("no-second-defaults-table"[\s\S]*$/, "");
const files = { "tests/js/git-config-bootstrap.test.mjs": BOOTSTRAP_AT_BASE, "tests/test_rules.py": PY };
const readAtBase = (file) => files[file] ?? null;
const testFiles = Object.keys(files);

test("a test case that names an older test, or whose id is one, maps to it; one that names none maps to nothing", () => {
  const cases = [
    { test_case_id: "first-use-writes-d21-defaults-with-worktree-root", description: "The older test first-use-writes-d21-defaults expects the written file to hold worktree_root" },
    { test_case_id: "test_old_rule", description: "the rule changes" },
    { test_case_id: "no-second-defaults-table", description: "gitconf.mjs no longer defines a second table" },
    { test_case_id: "named", description: "x", existing_test: { test_file: "tests/test_rules.py", test_function: "test_other" } },
    { test_case_id: "unknown-older", description: "The existing test nowhere-to-be-found keeps its name" },
  ];

  const found = existingTestsOfCases(cases, { testFiles, readAtBase });

  assert.deepEqual(found, [
    { test_case_id: "first-use-writes-d21-defaults-with-worktree-root", test_file: "tests/js/git-config-bootstrap.test.mjs", test_function: "first-use-writes-d21-defaults", said: false },
    { test_case_id: "test_old_rule", test_file: "tests/test_rules.py", test_function: "test_old_rule", said: false },
    { test_case_id: "named", test_file: "tests/test_rules.py", test_function: "test_other", said: true },
  ]);
});

test("an older test two files declare maps to nothing: pb cannot tell which, so the placeholders step decides", () => {
  const twice = { "tests/a.test.mjs": BOOTSTRAP, "tests/b.test.mjs": BOOTSTRAP };
  const found = existingTestsOfCases([{ test_case_id: "c", description: "the older test first-use-writes-d21-defaults changes" }], { testFiles: Object.keys(twice), readAtBase: (file) => twice[file] });
  assert.deepEqual(found, []);
});

// A test made per row of a table is declared by its template header; the row's label is no test of its own.
const TABLE = [
  "const CALLS = [",
  '  ["a direct old-path Agent call", () => 1],',
  "];",
  "for (const [label] of CALLS) {",
  "  test(`no run state allows ${label} silently`, () => {",
  "    assert.ok(true);",
  "  });",
  "}",
  'describe("the gate", () => {});',
  "",
].join("\n");

test("a template header declares the tests its table makes; a table label or a describe block is no test", () => {
  assert.equal(declaresTest(TABLE, "no run state allows a direct old-path Agent call silently"), true);
  assert.equal(declaresTest(TABLE, "a direct old-path Agent call"), false);
  assert.equal(declaresTest(TABLE, "the gate"), false);
  assert.equal(testBlockOf(TABLE, "no run state allows a direct old-path Agent call silently"), "  test(`no run state allows ${label} silently`, () => {\n    assert.ok(true);\n  });\n}\n");
});

// Every check that compares a test of the task before the task with the test now reads one resolver: the name before
// (older, null when the file declared no such test) and the name now (now, null when the file no longer declares it).
// Live, T12c2 Task 131 (2026-12-16): the task flipped two older tests from "allowed" to "denied" and renamed them; the
// placeholders check wanted the old name, the coverage check the new one, and four rows stuck.
const ALLOWED = 'test("subagent is allowed", () => {\n  allow();\n});\n';
const DENIED = 'test("subagent is denied", () => {\n  deny();\n});\n';
const REWRITTEN = 'test("subagent is allowed", () => {\n  deny();\n});\n';
const NEW = 'test("brand new", () => {\n  deny();\n});\n';
const file = "tests/js/gate.test.mjs";
const RESOLVE_CASES = [
  { name: "unchanged", row: "subagent is allowed", base: ALLOWED, now: ALLOWED, want: { older: "subagent is allowed", now: "subagent is allowed", why: null } },
  { name: "renamed by the task, the list's earlier name", row: "subagent is denied", earlier: ["subagent is allowed"], base: ALLOWED, now: DENIED, want: { older: "subagent is allowed", now: "subagent is denied", why: null } },
  { name: "renamed by the task, its test case's existing_test", row: "subagent is denied", caseTest: { test_file: file, test_function: "subagent is allowed" }, base: ALLOWED, now: DENIED, want: { older: "subagent is allowed", now: "subagent is denied", why: null } },
  { name: "rewritten by the task", row: "subagent is allowed", base: ALLOWED, now: REWRITTEN, want: { older: "subagent is allowed", now: "subagent is allowed", why: null } },
  { name: "deleted by the task", row: "subagent is allowed", base: ALLOWED, now: "", want: { older: "subagent is allowed", now: null, why: null } },
  { name: "a table label, no test", row: "a direct old-path Agent call", base: TABLE, now: TABLE, want: { older: null, now: null, why: `${file} holds a direct old-path Agent call only as other text (a table row's label, a describe block or a comment), not as a test of its own` } },
  { name: "added new by the task", row: "brand new", base: ALLOWED, now: ALLOWED + NEW, want: { older: null, now: "brand new", why: `${file} declared no test brand new` } },
  { name: "a file the task added", row: "brand new", base: null, now: NEW, want: { older: null, now: "brand new", why: `${file} was not there before the task` } },
];

for (const { name, row, earlier = [], caseTest = null, base, now, want } of RESOLVE_CASES) {
  test(`one resolver reads a test of the task before and now: ${name}`, () => {
    assert.deepEqual(resolveTestName({ test_file: file, test_function: row }, { earlierNames: earlier, caseTest, textAtBase: base, textNow: now }), want);
  });
}

test("a test case whose existing_test names no test the file declared before the task maps to nothing", () => {
  const atBase = { [file]: TABLE };
  const found = existingTestsOfCases([{ test_case_id: "old-path", description: "x", existing_test: { test_file: file, test_function: "a direct old-path Agent call" } }], { testFiles: [file], readAtBase: (f) => atBase[f] ?? null });
  assert.deepEqual(found, []);
});

// The agents read the list with every rename applied (pb's tests-now.json), so a list they write back can carry a split's
// second row itself: it is the split's row, not a second test of that id.
test("a list written back with a split's own rows reads as the split, once", () => {
  const split = { t1: [{ test_function: "bills_61s_as_2" }, { test_function: "bills_59s_as_1" }] };
  const written = [{ test_id: "t1", test_file: "tests/a.mjs", test_function: "bills_61s_as_2" }, { test_id: "t1-2", test_file: "tests/a.mjs", test_function: "bills_59s_as_1" }];

  assert.deepEqual(applyRenames(written, split).map(({ test_id: id, test_function: name }) => [id, name]), [["t1", "bills_61s_as_2"], ["t1-2", "bills_59s_as_1"]]);
});
