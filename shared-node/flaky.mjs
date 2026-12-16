// A test that fails and then passes on the same tree is flaky: no code change made the difference, so its failure says
// nothing of the work. pb runs a failing check once more before it believes it (pb test --full, a build step's check of
// the tests outside its own) and keeps only what both runs say. A flaky test is then neither a real red (it sends no
// build back and refuses no step) nor an unseen green: the record lists it, and the gate question and the report say it
// plainly. Pure, with no node: imports, so the report and the gate facts read it alike.

const failedRun = ({ exitCode, timedOut }) => exitCode !== 0 || timedOut === true;

// Whether a run is run once more before pb believes it: one that failed and finished. A run stopped at its limit is not:
// a hang hangs again, and a second run doubled the wait (2026-12-16).
export const runsAgain = (run) => failedRun(run) && run.timedOut !== true;

// What a failing run names: its failure lines, or its runner when it names none (it timed out, or its output is not read).
const named = (run) => ((run.failures ?? []).length > 0 ? run.failures : run.timedOut ? [`runner ${run.runner} timed out`] : []);

// first: a failing run; again: the same plan run once more on the same tree. Returns the run that stands: again's, with
// only the failures both runs share, and flaky listing the ones only one of them had. A check that named no failing test
// both times stays as again ran: pb cannot tell which test flips. A check whose failures all flipped stands as passed,
// with firstExitCode keeping what the run that failed said. A rerun stopped at its limit, or never started for want of
// what its pass left of it (passBudget), says nothing of the tests: first stands, with rerun keeping what became of it.
export function settleFlaky(first, again) {
  if (!failedRun(first)) return first;
  if (again.timedOut === true) return { ...first, rerun: again };
  const before = named(first);
  if (!failedRun(again)) return before.length === 0 ? again : { ...again, flaky: before, firstExitCode: first.exitCode };
  const after = named(again);
  if (before.length === 0 || after.length === 0) return again;
  const shared = after.filter((line) => before.includes(line));
  const flipped = [...before.filter((line) => !after.includes(line)), ...after.filter((line) => !before.includes(line))];
  if (flipped.length === 0) return again;
  if (shared.length === 0) {
    const { failures: _failures, ...rest } = again;
    return { ...rest, exitCode: 0, timedOut: false, flaky: flipped, firstExitCode: first.exitCode };
  }
  return { ...again, failures: shared, flaky: flipped };
}

// The flaky tests of a record, per runner: what the report and the gate question list.
export function flakyRows(record) {
  const runs = Array.isArray(record?.runs) ? record.runs : [];
  return runs.filter((run) => Array.isArray(run.flaky) && run.flaky.length > 0).map(({ runner, flaky }) => ({ runner, tests: flaky }));
}

// A failure line told as its test: without the reporter's mark ("✖ ", "FAILED ", "not ok 3 - ", "(fail) ").
export const flakyTestName = (line) => String(line).replace(/^(?:FAIL|FAILED|ERROR|×|✗|✖|●|not ok \d+ -|--- FAIL:|\(fail\))\s+/, "");
