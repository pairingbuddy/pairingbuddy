// How a build step's check of the tests outside its own reads a run. Two holes, found by pb's own build (2026-12):
// node's "✖ failing tests:" summary line read as a failing test, so a run whose only failures are the task's own
// placeholders was refused; and a run that ran no test at all (pytest exit 5, node passing only the file itself) passed
// silently though its files hold tests.
import { test } from "node:test";
import assert from "node:assert/strict";

import { ranNoTestIn, runPlan } from "../../shared-node/test-run.mjs";

const printing = (lines, exitCode) => ({ runner: "node", argv: [process.execPath, "-e", `console.log(${JSON.stringify(lines.join("\n"))}); process.exit(${exitCode})`], timeoutMs: 30_000 });

test("node's failing-tests summary line is not a failing test", async () => {
  const run = await runPlan(printing(["✔ older (0.6ms)", "✖ t1 (0.1ms)", "ℹ tests 2", "✖ failing tests:", "", "test at a.test.mjs:3:1", "✖ t1 (0.1ms)"], 1), process.cwd());
  assert.deepEqual(run.failures, ["✖ t1"]);
});

const holds = (map) => (file) => map[file] === true;

test("pytest that collected no test from files holding tests ran no test", () => {
  const why = ranNoTestIn({ argv: ["uv", "run", "pytest", "tests/test_a.py"], exitCode: 5, excerpt: "no tests ran in 0.01s" }, holds({ "tests/test_a.py": true }));
  assert.match(why, /ran no test/);
  assert.match(why, /tests\/test_a\.py/);
});

test("pytest that collected no test from a helper the pattern matched is no failure", () => {
  assert.equal(ranNoTestIn({ argv: ["pytest", "tests/test_helpers.py"], exitCode: 5, excerpt: "" }, holds({})), null);
});

test("node that passed only the files themselves ran no test, when the files hold tests", () => {
  const run = { argv: ["node", "runner.mjs", "tests/js/a.test.mjs", "tests/js/b.test.mjs"], exitCode: 0, excerpt: "✔ tests/js/a.test.mjs (47ms)\n✔ tests/js/b.test.mjs (50ms)\nℹ tests 2\nℹ pass 2\nℹ fail 0\n" };
  assert.match(ranNoTestIn(run, holds({ "tests/js/a.test.mjs": true })), /tests\/js\/a\.test\.mjs/);
  assert.equal(ranNoTestIn(run, holds({})), null, "files with no test in them are helpers");
});

test("node that ran real tests ran tests", () => {
  const run = { argv: ["node", "--test", "tests/js/a.test.mjs"], exitCode: 0, excerpt: "✔ older (0.6ms)\n✔ newer (0.2ms)\nℹ tests 2\n" };
  assert.equal(ranNoTestIn(run, holds({ "tests/js/a.test.mjs": true })), null);
});

test("a failing run is judged by its failures, not as one that ran no test", () => {
  assert.equal(ranNoTestIn({ argv: ["node", "--test", "a.test.mjs"], exitCode: 1, excerpt: "✖ a.test.mjs\n" }, holds({ "a.test.mjs": true })), null);
});

test("a runner whose output pb cannot read is taken as having run its tests", () => {
  assert.equal(ranNoTestIn({ argv: ["go", "test", "./pkg"], exitCode: 0, excerpt: "ok  pkg 0.1s" }, holds({ "./pkg": true })), null);
});

test("a file defines tests when it has a test function or a test call, in the usual languages", async () => {
  const { definesTests } = await import("../../shared-node/test-run.mjs");
  for (const text of ["def test_total():\n", "    async def test_it(self):\n", 'test("x", () => {});\n', 'it.only("x", () => {})\n', 'describe("x", () => {})\n', "func TestTotal(t *testing.T) {\n"]) assert.equal(definesTests(text), true, text);
  for (const text of ["export const fixture = 1;\n", "def make_repo():\n", "const contest = 1;\n", "latest(1)\n"]) assert.equal(definesTests(text), false, text);
});

// A suite wrapper (a pytest test that runs node --test over the JS list) fails as one test, and pytest prints the JS
// runner's report under it with an "E" in front of each line. pb keeps the failures in there apart, as nested, so a
// check can tell a wrapper that fails only on the task's own waiting tests from one that fails on a real break (pb's own
// build, Rework 1 in T11w, 2026-12-08).
test("the failures a wrapper's report holds under pytest's E lines are kept apart as nested", async () => {
  const run = await runPlan(printing([
    "tests/test_js_suite.py::test_listed_js_files_pass FAILED",
    "E       AssertionError: node --test failed:",
    "E         TAP version 13",
    "E         # Subtest: tests/js/a.test.mjs",
    "E             not ok 2 - first-use-writes-d21-defaults",
    "E         not ok 1 - tests/js/a.test.mjs",
    "E         ✖ no-second-defaults-table (3ms)",
    "FAILED tests/test_js_suite.py::test_listed_js_files_pass - AssertionError: node --test failed:",
  ], 1), process.cwd());
  assert.deepEqual(run.failures, ["FAILED tests/test_js_suite.py::test_listed_js_files_pass"]);
  assert.deepEqual(run.nested, ["not ok 2 - first-use-writes-d21-defaults", "not ok 1 - tests/js/a.test.mjs", "✖ no-second-defaults-table"]);
});
