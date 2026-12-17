// The failures a task's full suite already had before the task changed anything (its baseline, recorded by pb test
// --baseline in intake), and the rule that judges a later full run against it. Pure: pb, the gate facts and the report
// read it alike.

// The runner name test-run.mjs gives a lint check.
const LINT_RUNNER = "lint";

// A run is the same check as a baseline run when it is the same runner (a lint check: the same command).
export const runKey = ({ runner, argv = [] }) => (runner === LINT_RUNNER ? `${LINT_RUNNER} ${argv.join(" ")}` : runner);
export const failed = ({ exitCode, timedOut }) => exitCode !== 0 || timedOut === true;

// A baseline recorded past a base merge on a unit that was green before it (greenBefore: the head of that green suite)
// excuses nothing: every failure since is the merge's or the task's, and the task mends it (live, 2026-12-17: Mends 3
// and 4 of PR 159 recorded their baseline on the conflicted merge, the nine tests it broke were excused, and both passed).
const strict = (baseline) => typeof baseline?.greenBefore === "string";

// The unit's green point a baseline is judged from: the newest passing suite (suites: { passed, head }, a task end's or a
// take-in's) HEAD holds, when HEAD holds a base merge (merges: shas) it does not hold; else null. holds(sha, of): sha is
// under of.
export function greenBefore({ suites, merges, holds }) {
  const greens = (suites ?? []).filter((suite) => suite?.passed === true && typeof suite.head === "string" && holds(suite.head, "HEAD"));
  const newest = greens.find((suite) => greens.every((other) => holds(other.head, suite.head)));
  if (newest === undefined) return null;
  return (merges ?? []).some((sha) => !holds(sha, newest.head)) ? newest.head : null;
}

// A failing run the baseline excuses: the same check failed at baseline too, and every test it names failed then. A run
// that names no failing test (it could not start, or its runner's output is not read) is excused only when its baseline
// run named none either and exited the same way: a broken runner, still broken the same way.
function excused(run, baseRun) {
  if (baseRun === undefined || !failed(baseRun)) return false;
  const now = run.failures ?? [];
  const then = baseRun.failures ?? [];
  if (now.length === 0) return then.length === 0 && baseRun.exitCode === run.exitCode && baseRun.timedOut === run.timedOut;
  return now.every((line) => then.includes(line));
}

// Whether the task's baseline excuses a failing run: the same check failed the same way before the task.
export const excusedByBaseline = (run, baseline) => Array.isArray(baseline?.runs) && !strict(baseline) && excused(run, baseline.runs.find((each) => runKey(each) === runKey(run)));

// The failures a baseline excuses, per check: broken when the check names no failing test (it could not run any).
const preexistingRow = (run) => ({ runner: runKey(run), failures: run.failures ?? [], broken: (run.failures ?? []).length === 0 });

// The baseline's own failing checks, as the report and the question list them.
export const baselineFailures = (baseline) => (Array.isArray(baseline?.runs) && !strict(baseline) ? baseline.runs.filter(failed).map(preexistingRow) : []);

// A full-suite record judged against the task's baseline: it passes when every failing run is excused, and lists the
// excused ones, so the human still sees them. No baseline (a run opened before there was one) judges as before.
export function judgedRecord(record, baseline) {
  if (!Array.isArray(baseline?.runs) || strict(baseline)) return record;
  const byKey = new Map(baseline.runs.map((run) => [runKey(run), run]));
  const failing = record.runs.filter(failed);
  const kept = failing.filter((run) => excused(run, byKey.get(runKey(run))));
  if (kept.length === 0) return record;
  return { ...record, passed: kept.length === failing.length, preexisting: kept.map(preexistingRow) };
}
