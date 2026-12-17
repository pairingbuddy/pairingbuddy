// A baseline recorded past a base merge never excuses what the merge broke. Live, 2026-12-17: Mends 3 and 4 of PR 159
// recorded their baseline on the conflicted merge, so the nine JS tests the merge broke failed at baseline too, were
// excused as "already failing", and each Mend's full suite passed while the unit's side was red. The family: every
// baseline taken on a tree that holds a base merge the unit's last green suite did not hold (a Mend's, a take-in's
// baseline again) excuses nothing, and judges test files no runner reaches from that green point too.
import { test } from "node:test";
import assert from "node:assert/strict";

import { baselineFailures, excusedByBaseline, greenBefore, judgedRecord } from "../../shared-node/baseline.mjs";
import { shrinkProblems, suiteReach } from "../../shared-node/suite-shrink.mjs";

// A line of history: a (green task end) -> m (base merge) -> b (baseline) ; x is off the line.
const ORDER = ["a", "m", "b"];
const holds = (sha, of) => {
  const at = (s) => (s === "HEAD" ? ORDER.length - 1 : ORDER.indexOf(s));
  return at(sha) !== -1 && at(of) !== -1 && at(sha) <= at(of);
};

test("the green point: the newest passing unit suite HEAD holds, when HEAD holds a base merge it does not", () => {
  assert.equal(greenBefore({ suites: [{ passed: true, head: "a" }], merges: ["m"], holds }), "a");
  assert.equal(greenBefore({ suites: [{ passed: true, head: "a" }], merges: [], holds }), null, "no merge since: nothing is the merge's");
  assert.equal(greenBefore({ suites: [{ passed: false, head: "a" }], merges: ["m"], holds }), null, "a red suite is no green point");
  assert.equal(greenBefore({ suites: [{ passed: true, head: "a" }, { passed: true, head: "b" }], merges: ["m"], holds }), null, "a green suite past the merge holds it");
  assert.equal(greenBefore({ suites: [{ passed: true, head: "x" }], merges: ["m"], holds }), null, "a suite HEAD does not hold is not the unit's line");
  assert.equal(greenBefore({ suites: [null, undefined, { passed: true }], merges: ["m"], holds }), null);
});

const red = { runner: "node", argv: [], exitCode: 1, timedOut: false, failures: ["✖ plan store"] };
const green = { runner: "node", argv: [], exitCode: 0, timedOut: false };

test("a baseline past the merge on a green unit excuses no failure, so the Mend's suite must pass outright", () => {
  const loose = { runs: [red], greenBefore: null };
  const strict = { runs: [red], greenBefore: "a" };
  const facts = { mergedSince: false };
  assert.equal(judgedRecord({ passed: false, runs: [red] }, loose, facts).passed, true, "the old rule excused it");
  assert.equal(excusedByBaseline(red, loose, facts), true);
  assert.equal(judgedRecord({ passed: false, runs: [red] }, strict, facts).passed, false);
  assert.equal(excusedByBaseline(red, strict, facts), false);
  assert.deepEqual(baselineFailures(strict, facts), [], "nothing is told as already failing: it is the task's to mend");
  assert.equal(judgedRecord({ passed: true, runs: [green] }, strict, facts).passed, true);
});

test("a test file the merge brought where no runner reaches it is unreached, though the baseline already had it", () => {
  const config = { runners: { pytest: { command: "pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: [] } }, default_runner: "pytest" };
  const files = ["tests/test_a.py", "tests/js/merged.test.mjs"];
  const run = { runner: "pytest", argv: [], exitCode: 0, timedOut: false, excerpt: "==== 3 passed in 1s ====" };
  const loose = { runs: [run], reach: suiteReach(config, files) };
  const strict = { ...loose, greenBefore: "a", greenReach: suiteReach(config, ["tests/test_a.py"]) };
  const facts = { runs: [run], reach: suiteReach(config, files), task: "Mend 3", config };
  assert.deepEqual(shrinkProblems({ ...facts, baseline: loose }), []);
  assert.deepEqual(shrinkProblems({ ...facts, baseline: strict }).map(({ kind, files: named }) => [kind, named]), [["unreached", ["tests/js/merged.test.mjs"]]]);
});
