// A change must never make the full suite run fewer tests unseen. Live, plan task 132a (2026-12-17): the task ported Python
// tests to node files outside the node runner's folder and deleted the file that used to run them, so 43 test files left
// the suite, and the task end, the safety net and publish all passed. The family: a test file deleted and not replaced, a
// test file moved or ported where no runner reaches it, a runner config narrowed, and a test count that falls against the
// task's baseline. A file no runner reaches is red; a loss or a fall is a doubt the human's G:publish answer settles.
import { test } from "node:test";
import assert from "node:assert/strict";

import { judgedShrink, shrankDoubt, shrinkProblems, shrinkText, suiteReach, testCountOf } from "../../shared-node/suite-shrink.mjs";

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
  const problems = shrinkProblems({ baseline, runs: [run("node", 5), run("pytest", 0)], reach: now, config: CONFIG });
  assert.deepEqual(problems.map(({ kind }) => kind), ["unreached", "lost", "count"]);
  const text = shrinkText(problems);
  assert.match(text, /tests\/hooks\/hooks\.test\.mjs/);
  assert.match(text, /node \(tests\/js, \*\.test\.mjs\)/, "names each runner's reach");
  assert.match(text, /tests\/test_hooks\.py/);
  assert.match(text, /the suite runs 3 fewer tests: 8 before the task, 5 now/);
  assert.match(text, /pytest 3 → 0/);
});

// The intent is that nothing is lost, not that every file stays where it was: tests moved, merged into a shared file or
// renamed on purpose leave the suite running as many tests as before, and that is no loss (live: a task moved 7 passing
// tests into a shared file, and the guard read it as a shrink).
test("test files moved, merged into a shared file or renamed are no loss while the suite runs as many tests", () => {
  const baseline = baselineOf(["tests/test_one.py", "tests/js/two.test.mjs", "tests/js/three.test.mjs"], [run("node", 4), run("pytest", 2)]);
  const now = suiteReach(CONFIG, ["tests/js/shared.test.mjs"]);
  assert.deepEqual(shrinkProblems({ baseline, runs: [run("node", 6), run("pytest", 0)], reach: now, config: CONFIG }), []);
  assert.deepEqual(shrinkProblems({ baseline, runs: [run("node", 5), run("pytest", 0)], reach: now, config: CONFIG }).map(({ kind }) => kind), ["lost", "count"], "one test fewer is a loss again");
});

test("a runner config narrowed so a test file still there falls out of reach is a loss, said as out of reach", () => {
  const files = ["tests/js/a.test.mjs", "tests/js/deep/b.test.mjs"];
  const baseline = baselineOf(files, [run("node", 2)]);
  const narrowed = { runners: { node: { command: "node --test", test_directory: "tests/js", file_pattern: "tests/js/*.test.mjs", run_args: [] } }, default_runner: "node" };
  const problems = shrinkProblems({ baseline, runs: [run("node", 1)], reach: suiteReach(narrowed, files), config: narrowed });
  const text = shrinkText(problems);
  assert.match(text, /tests\/js\/deep\/b\.test\.mjs \(still there, no runner reaches it\)/);
});

test("a runner whose wrapper runs fewer files than its folder holds is caught by the count alone", () => {
  const files = ["tests/js/a.test.mjs", "tests/js/sub/b.test.mjs"];
  const baseline = baselineOf(files, [run("node", 10)]);
  const problems = shrinkProblems({ baseline, runs: [run("node", 4)], reach: suiteReach(CONFIG, files), config: CONFIG });
  assert.deepEqual(problems.map(({ kind }) => kind), ["count"]);
});

// Who removes tests is the human, and the G:publish answer is where they say so: no task text excuses a loss. A test they
// cut (pb human cut-test) is theirs already: its file and its count are no loss.
test("only the human's cuts excuse a loss and a fall; the task text does not", () => {
  const baseline = baselineOf(["tests/js/a.test.mjs", "tests/js/old.test.mjs"], [run("node", 4)]);
  const facts = { baseline, runs: [run("node", 2)], reach: suiteReach(CONFIG, ["tests/js/a.test.mjs"]), config: CONFIG };
  const cut = (file) => [{ id: "t1", selector: { test_file: file, test_function: "t1" } }];
  assert.deepEqual(shrinkProblems({ ...facts, task: "Delete `tests/js/old.test.mjs`: its subject is gone." }).map(({ kind }) => kind), ["lost", "count"], "the task's words are no answer");
  assert.deepEqual(shrinkProblems({ ...facts, cuts: cut("tests/js/old.test.mjs") }).map(({ kind }) => kind), ["count"], "a cut excuses its own file and one test");
  const one = { baseline, runs: [run("node", 3)], reach: suiteReach(CONFIG, ["tests/js/a.test.mjs", "tests/js/old.test.mjs"]), config: CONFIG };
  assert.deepEqual(shrinkProblems({ ...one, cuts: cut("tests/js/a.test.mjs") }), [], "one cut test, one fewer");
  assert.deepEqual(shrinkProblems({ ...one, runs: [run("node", 1)], cuts: cut("tests/js/a.test.mjs") }).map(({ kind }) => kind), ["count"], "one cut test, three fewer");
});

test("the doubt G:publish lists says the count first, then the files, and asks whether the task meant it", () => {
  const baseline = baselineOf(["tests/js/a.test.mjs", "tests/js/old.test.mjs"], [run("node", 4)]);
  const problems = shrinkProblems({ baseline, runs: [run("node", 2)], reach: suiteReach(CONFIG, ["tests/js/a.test.mjs"]), config: CONFIG });
  assert.match(shrankDoubt(problems), /^the suite runs 2 fewer tests: 4 before the task, 2 now \(node 4 → 2\); 1 test file a runner ran before the task is no longer run: tests\/js\/old\.test\.mjs\. Did the task mean to remove these tests\?$/);
});

test("files that looked like tests and no runner reached before the task are not the task's", () => {
  const baseline = baselineOf(["tests/js/a.test.mjs", "fixtures/test_sample.py"], [run("node", 1)]);
  const now = suiteReach(CONFIG, ["tests/js/a.test.mjs", "fixtures/test_sample.py"]);
  assert.deepEqual(shrinkProblems({ baseline, runs: [run("node", 1)], reach: now, config: CONFIG }), []);
});

test("no baseline reach, or a count a run does not say, judges nothing it cannot read", () => {
  const runs = [run("node", 1)];
  assert.deepEqual(shrinkProblems({ baseline: { runs: [run("node", 9)] }, runs, reach: suiteReach(CONFIG, []), config: CONFIG }).map(({ kind }) => kind), ["count"]);
  assert.deepEqual(shrinkProblems({ baseline: baselineOf([], [{ ...run("node", 0), excerpt: "?" }]), runs, reach: suiteReach(CONFIG, []), config: CONFIG }), []);
  assert.deepEqual(shrinkProblems({ baseline: undefined, runs, reach: suiteReach(CONFIG, []), config: CONFIG }), []);
});

test("a record with a file no runner reaches does not pass; a loss or a fall keeps it green, kept beside it as a doubt", () => {
  const baseline = baselineOf(["tests/js/a.test.mjs", "tests/js/b.test.mjs"], [run("node", 2)]);
  const record = { passed: true, runs: [run("node", 1)] };
  const shrunk = judgedShrink(record, { baseline, reach: suiteReach(CONFIG, ["tests/js/a.test.mjs"]), config: CONFIG });
  assert.equal(shrunk.passed, true);
  assert.equal(shrunk.shrink, undefined);
  assert.deepEqual(shrunk.shrank.map(({ kind }) => kind), ["lost", "count"]);
  const unreached = judgedShrink({ passed: true, runs: [run("node", 2)] }, { baseline, reach: suiteReach(CONFIG, ["tests/js/a.test.mjs", "tests/js/b.test.mjs", "tests/agents/c.test.mjs"]), config: CONFIG });
  assert.equal(unreached.passed, false);
  assert.deepEqual(unreached.shrink.map(({ kind }) => kind), ["unreached"]);
  const whole = { passed: true, runs: [run("node", 2)] };
  assert.equal(judgedShrink(whole, { baseline, reach: suiteReach(CONFIG, ["tests/js/a.test.mjs", "tests/js/b.test.mjs"]), config: CONFIG }), whole);
  // A run red for other reasons keeps its own failure.
  assert.equal(judgedShrink({ ...record, passed: false }, { baseline, reach: suiteReach(CONFIG, ["tests/js/a.test.mjs"]), config: CONFIG }).passed, false);
});
