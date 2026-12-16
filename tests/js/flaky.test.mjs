// A test that fails and then passes on the same tree is flaky: no code change made the difference. pb runs a failing
// check once more before it believes it, keeps only the failures both runs share, and lists the rest as flaky, so a
// flaky test neither sends a build back as a real red nor passes unseen as a green.
import { test } from "node:test";
import assert from "node:assert/strict";

import { flakyRows, runsAgain, settleFlaky } from "../../shared-node/flaky.mjs";

const run = (exitCode, failures, extra = {}) => ({ runner: "node", argv: ["node", "--test", "tests"], exitCode, timedOut: false, ...(failures === undefined ? {} : { failures }), ...extra });

test("a check that passes the second time is green, and its failures the first time are flaky", () => {
  const settled = settleFlaky(run(1, ["✖ older"]), run(0));
  assert.equal(settled.exitCode, 0);
  assert.deepEqual(settled.flaky, ["✖ older"]);
  assert.equal(settled.firstExitCode, 1, "the record keeps what the first run said");
});

test("only the failures both runs share count; the others are flaky", () => {
  const settled = settleFlaky(run(1, ["✖ a", "✖ b"]), run(1, ["✖ b", "✖ c"]));
  assert.equal(settled.exitCode, 1);
  assert.deepEqual(settled.failures, ["✖ b"]);
  assert.deepEqual(settled.flaky, ["✖ a", "✖ c"]);
});

test("a check that fails the same way twice is a real red with nothing flaky", () => {
  const settled = settleFlaky(run(1, ["✖ a"]), run(1, ["✖ a"]));
  assert.deepEqual(settled.failures, ["✖ a"]);
  assert.equal(settled.flaky, undefined);
});

test("two runs that fail on different tests each time share no failure: every one is flaky, and the check is not red", () => {
  const settled = settleFlaky(run(1, ["✖ a"]), run(1, ["✖ b"]));
  assert.equal(settled.exitCode, 0);
  assert.deepEqual(settled.flaky, ["✖ a", "✖ b"]);
  assert.equal(settled.firstExitCode, 1);
});

test("a check that names no failing test either time stays red: pb cannot tell which test flips", () => {
  const settled = settleFlaky(run(2), run(2));
  assert.equal(settled.exitCode, 2);
  assert.equal(settled.flaky, undefined);
});

test("a check that timed out and then passed is flaky by its runner", () => {
  const settled = settleFlaky({ ...run(null), timedOut: true }, run(0));
  assert.equal(settled.exitCode, 0);
  assert.deepEqual(settled.flaky, ["runner node timed out"]);
});

// A rerun draws from what its pass left of the runner's limit, so it can be stopped, or never start, for want of time: it
// then says nothing of the tests, and the first run's failures stand.
test("a rerun stopped at its limit, or never started, leaves the first run's failures standing", () => {
  for (const rerun of [{ ...run(null), timedOut: true, durationMs: 300 }, { ...run(null), timedOut: true, notStarted: true, limitSeconds: 10, sharedRuns: 2, durationMs: 0 }]) {
    const settled = settleFlaky(run(1, ["✖ a"]), rerun);
    assert.equal(settled.exitCode, 1);
    assert.deepEqual(settled.failures, ["✖ a"]);
    assert.equal(settled.flaky, undefined);
    assert.deepEqual(settled.rerun, rerun, "the record keeps what became of the rerun");
  }
});

test("the flaky rows of a record, per runner, for the report and the gate", () => {
  const record = { runs: [{ ...run(0), flaky: ["✖ a"] }, run(0), { ...run(1, ["✖ c"]), runner: "pytest", flaky: ["FAILED t.py::x"] }] };
  assert.deepEqual(flakyRows(record), [{ runner: "node", tests: ["✖ a"] }, { runner: "pytest", tests: ["FAILED t.py::x"] }]);
  assert.deepEqual(flakyRows({ runs: [run(0)] }), []);
  assert.deepEqual(flakyRows(undefined), []);
});

// A run stopped at its limit is not run again: a hang hangs again, and a second run doubled the wait (2026-12-16).
test("only a failing run that finished runs again: a pass, and a run stopped at its limit, do not", () => {
  assert.equal(runsAgain(run(1, ["✖ older"])), true);
  assert.equal(runsAgain(run(0)), false);
  assert.equal(runsAgain({ ...run(null), timedOut: true }), false);
});
