// A task can change tests that were there before it: a rework from the human's answer ("update the two older tests to
// expect worktree_root"), a bug fix whose older test pinned the bug. pb's own build, Rework 1 in T11w (2026-12-08): the
// placeholders step could list only tests it created, so the two older tests were no test of the task; RED for another
// test rewrote them, and pb refused it three times for breaking tests that were not the task's. These are the pieces pb
// reads such tests with: which older test a test case names, whether a file declares a test, and a test's own lines.
import { test } from "node:test";
import assert from "node:assert/strict";

import { declaresTest, testBlockOf } from "../../shared-node/test-names.mjs";
import { existingTestsOfCases } from "../../shared-node/existing-tests.mjs";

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
