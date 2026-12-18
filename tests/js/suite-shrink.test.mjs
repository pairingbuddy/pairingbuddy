// A change must never make the full suite run fewer tests unseen. Live, plan task 132a (2026-12-17): the task ported Python
// tests to node files outside the node runner's folder and deleted the file that used to run them, so 43 test files left
// the suite, and the task end, the safety net and publish all passed. The family: a test file deleted and not replaced, a
// test file moved or ported where no runner reaches it, a runner config narrowed, and a test count that falls against the
// task's baseline. A fall is fine only when the task states the removal.
import { test } from "node:test";
import assert from "node:assert/strict";

import { judgedShrink, shrinkProblems, shrinkText, statesRemoval, suiteReach, testCountOf } from "../../shared-node/suite-shrink.mjs";

const CONFIG = {
  runners: {
    node: { command: "node --test", test_directory: "tests/js", file_pattern: "*.test.mjs", run_args: [] },
    pytest: { command: "pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: [] },
  },
  default_runner: "node",
};

const run = (runner, count, extra = {}) => ({ runner, argv: [], exitCode: 0, timedOut: false, excerpt: `ok\nℹ tests ${count}\nℹ pass ${count}\n`, ...extra });
const baselineOf = (files, runs, config = CONFIG) => ({ runs, reach: suiteReach(config, files) });

test("the count of a run is read off the closing summary of node, pytest, jest and vitest; an unread one is null", () => {
  assert.equal(testCountOf({ excerpt: "ℹ tests 12\nℹ suites 0\nℹ pass 12\n" }), 12);
  assert.equal(testCountOf({ excerpt: "1..3\n# tests 3\n# pass 3\n" }), 3);
  assert.equal(testCountOf({ excerpt: "==== 1 failed, 119 passed, 2 skipped, 1 warning in 3.2s ====" }), 122);
  assert.equal(testCountOf({ excerpt: "Tests:       1 failed, 11 passed, 12 total" }), 12);
  assert.equal(testCountOf({ excerpt: " Tests  9 passed (9)" }), 9);
  assert.equal(testCountOf({ excerpt: "all good" }), null);
  assert.equal(testCountOf({ count: 7, excerpt: "" }), 7, "a count kept on the run wins");
});

test("the suite's reach: every test file a runner takes, and every file that looks like a test that none takes", () => {
  const reach = suiteReach(CONFIG, ["tests/js/a.test.mjs", "tests/test_b.py", "tests/agents/c.test.mjs", "tests/js/helper.mjs", "src/x.mjs", "node_modules/p/d.test.js"]);
  assert.deepEqual(reach, { reached: ["tests/js/a.test.mjs", "tests/test_b.py"], unreached: ["tests/agents/c.test.mjs"] });
});

test("a test file ported where no runner reaches it, beside the deleted file it came from, refuses with both named", () => {
  const baseline = baselineOf(["tests/js/a.test.mjs", "tests/test_hooks.py"], [run("node", 5), run("pytest", 3)]);
  const now = suiteReach(CONFIG, ["tests/js/a.test.mjs", "tests/hooks/hooks.test.mjs"]);
  const problems = shrinkProblems({ baseline, runs: [run("node", 5), run("pytest", 0)], reach: now, task: "Port the Python tests to node:test.", config: CONFIG });
  assert.deepEqual(problems.map(({ kind }) => kind), ["unreached", "lost", "count"]);
  const text = shrinkText(problems);
  assert.match(text, /tests\/hooks\/hooks\.test\.mjs/);
  assert.match(text, /node \(tests\/js, \*\.test\.mjs\)/, "names each runner's reach");
  assert.match(text, /tests\/test_hooks\.py/);
  assert.match(text, /8 tests before the task, 5 now/);
  assert.match(text, /pytest 3 → 0/);
});

test("a deleted test file replaced by a reached one of the same name is no loss, in any of the usual spellings", () => {
  const baseline = baselineOf(["tests/test_hook_rules.py", "tests/js/b.test.mjs"], [run("node", 1), run("pytest", 2)]);
  const now = suiteReach(CONFIG, ["tests/js/hook-rules.test.mjs", "tests/js/b.test.mjs"]);
  assert.deepEqual(shrinkProblems({ baseline, runs: [run("node", 3)], reach: now, task: "port", config: CONFIG }), []);
});

test("a runner config narrowed so a test file still there falls out of reach is a loss, said as out of reach", () => {
  const files = ["tests/js/a.test.mjs", "tests/js/deep/b.test.mjs"];
  const baseline = baselineOf(files, [run("node", 2)]);
  const narrowed = { runners: { node: { command: "node --test", test_directory: "tests/js", file_pattern: "tests/js/*.test.mjs", run_args: [] } }, default_runner: "node" };
  const problems = shrinkProblems({ baseline, runs: [run("node", 1)], reach: suiteReach(narrowed, files), task: "t", config: narrowed });
  const text = shrinkText(problems);
  assert.match(text, /tests\/js\/deep\/b\.test\.mjs \(still there, no runner reaches it\)/);
});

test("a runner whose wrapper runs fewer files than its folder holds is caught by the count alone", () => {
  const files = ["tests/js/a.test.mjs", "tests/js/sub/b.test.mjs"];
  const baseline = baselineOf(files, [run("node", 10)]);
  const problems = shrinkProblems({ baseline, runs: [run("node", 4)], reach: suiteReach(CONFIG, files), task: "t", config: CONFIG });
  assert.deepEqual(problems.map(({ kind }) => kind), ["count"]);
});

test("a removal the task states excuses the loss and the fall; one it does not state is the build's to fix", () => {
  const baseline = baselineOf(["tests/js/a.test.mjs", "tests/js/old.test.mjs"], [run("node", 4)]);
  const now = suiteReach(CONFIG, ["tests/js/a.test.mjs"]);
  const facts = { baseline, runs: [run("node", 2)], reach: now, config: CONFIG };
  assert.deepEqual(shrinkProblems({ ...facts, task: "Delete `tests/js/old.test.mjs`: its subject is gone." }), []);
  assert.deepEqual(shrinkProblems({ ...facts, task: "Remove the old tests, whose subject is gone." }).map(({ kind }) => kind), ["lost"]);
});

// Live, 2026-12-18: a rework task's human answer "remove the 6 stale tests" became an approved tidy-up issue naming the
// file, refactoring deleted it, and the full suite still failed as a loss the task states no removal of.
test("a removal any human-approved record of the task names excuses the loss and the fall; one none names still fails", () => {
  const baseline = baselineOf(["tests/js/a.test.mjs", "tests/js/old.test.mjs"], [run("node", 4)]);
  const facts = { baseline, runs: [run("node", 2)], reach: suiteReach(CONFIG, ["tests/js/a.test.mjs"]), config: CONFIG };
  const issue = { file: "tests/js/old.test.mjs", issue_type: "remove-stale-tests", description: "Its subject is gone." };
  const rework = "**Rework 1**\n\n  **The human's answer:** remove the 6 stale tests";
  assert.deepEqual(shrinkProblems({ ...facts, task: "Tidy the tests.", approvals: { scope: { approved: true, issues: [issue] } } }), [], "an issue the human approved at G:scope");
  assert.deepEqual(shrinkProblems({ ...facts, task: rework, approvals: { scope: { approved: false, issues: [issue] } } }), [], "an issue that carries the human's answer");
  assert.deepEqual(shrinkProblems({ ...facts, task: "**The human's answer:** delete old.test.mjs, it is stale" }), [], "a human answer naming the file");
  assert.deepEqual(shrinkProblems({ ...facts, task: "Tidy the tests.", approvals: { cuts: [{ id: "t1", selector: { test_file: "tests/js/old.test.mjs", test_function: "t1" } }] } }), [], "a test the human cut");
  const unseen = shrinkProblems({ ...facts, task: "Tidy the tests.", approvals: { scope: { approved: false, issues: [issue] } } });
  assert.deepEqual(unseen.map(({ kind }) => kind), ["lost", "count"], "an issue no human saw approves nothing");
  assert.match(unseen[0].text, /tests\/js\/old\.test\.mjs/);
  const cutElsewhere = shrinkProblems({ ...facts, task: "Tidy the tests.", approvals: { cuts: [{ id: "t1", selector: { test_file: "tests/js/a.test.mjs" } }] } });
  assert.deepEqual(cutElsewhere.map(({ kind, files }) => [kind, files]), [["lost", ["tests/js/old.test.mjs"]]], "a cut of another file excuses its own tests, not this file");
});

test("what a task states it removes: a path, a file name, a folder or an extension on a line that says remove, delete or drop", () => {
  assert.equal(statesRemoval("Delete tests/js/old.test.mjs.", "tests/js/old.test.mjs"), true);
  assert.equal(statesRemoval("- remove `old.test.mjs`", "tests/js/old.test.mjs"), true);
  assert.equal(statesRemoval("Drop the tests under `tests/legacy/`", "tests/legacy/x/test_a.py"), true);
  assert.equal(statesRemoval("Retire every `.py` test", "tests/test_a.py"), true);
  assert.equal(statesRemoval("Port tests/test_a.py to node", "tests/test_a.py"), false, "porting is no removal");
  assert.equal(statesRemoval("Delete the cache.\nKeep tests/test_a.py", "tests/test_a.py"), false, "the removal word and the file share a line");
});

test("files that looked like tests and no runner reached before the task are not the task's", () => {
  const baseline = baselineOf(["tests/js/a.test.mjs", "fixtures/test_sample.py"], [run("node", 1)]);
  const now = suiteReach(CONFIG, ["tests/js/a.test.mjs", "fixtures/test_sample.py"]);
  assert.deepEqual(shrinkProblems({ baseline, runs: [run("node", 1)], reach: now, task: "t", config: CONFIG }), []);
});

test("no baseline reach, or a count a run does not say, judges nothing it cannot read", () => {
  const runs = [run("node", 1)];
  assert.deepEqual(shrinkProblems({ baseline: { runs: [run("node", 9)] }, runs, reach: suiteReach(CONFIG, []), task: "t", config: CONFIG }).map(({ kind }) => kind), ["count"]);
  assert.deepEqual(shrinkProblems({ baseline: baselineOf([], [{ ...run("node", 0), excerpt: "?" }]), runs, reach: suiteReach(CONFIG, []), task: "t", config: CONFIG }), []);
  assert.deepEqual(shrinkProblems({ baseline: undefined, runs, reach: suiteReach(CONFIG, []), task: "t", config: CONFIG }), []);
});

test("a shrunk record does not pass, and keeps the problems as its evidence; a green one with none is untouched", () => {
  const baseline = baselineOf(["tests/js/a.test.mjs", "tests/js/b.test.mjs"], [run("node", 2)]);
  const record = { passed: true, runs: [run("node", 1)] };
  const shrunk = judgedShrink(record, { baseline, reach: suiteReach(CONFIG, ["tests/js/a.test.mjs"]), task: "t", config: CONFIG });
  assert.equal(shrunk.passed, false);
  assert.deepEqual(shrunk.shrink.map(({ kind }) => kind), ["lost", "count"]);
  const whole = { passed: true, runs: [run("node", 2)] };
  assert.equal(judgedShrink(whole, { baseline, reach: suiteReach(CONFIG, ["tests/js/a.test.mjs", "tests/js/b.test.mjs"]), task: "t", config: CONFIG }), whole);
  // A run red for other reasons keeps its own failure, with the shrink beside it.
  assert.equal(judgedShrink({ ...record, passed: false }, { baseline, reach: suiteReach(CONFIG, ["tests/js/a.test.mjs"]), task: "t", config: CONFIG }).passed, false);
});
