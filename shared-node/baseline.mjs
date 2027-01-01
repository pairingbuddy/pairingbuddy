// The failures a task's full suite already had before the task changed anything (its baseline, recorded by pb test
// --baseline in intake), the rule that judges a later full run against it, and the one check every reader of a recorded
// suite goes through (suiteGreen). Pure: pb, the gate facts and the report read it alike.
import { missingPrograms } from "./env-guard.mjs";

// The runner name test-run.mjs gives a lint check.
const LINT_RUNNER = "lint";

// A run is the same check as a baseline run when it is the same runner (a lint check: the same command).
export const runKey = ({ runner, argv = [] }) => (runner === LINT_RUNNER ? `${LINT_RUNNER} ${argv.join(" ")}` : runner);
// A test runner that exited 0 having run no test (test-run.mjs runRecord: ranNone) failed too: not run is no pass.
export const failed = ({ exitCode, timedOut, ranNone }) => exitCode !== 0 || timedOut === true || ranNone === true;

// A baseline excuses a failure only when pb checked it for a green point before it (greenBefore recorded, and null: the
// unit was not green before a base merge it holds) and no merge came since it was taken (facts.mergedSince false, which
// the caller reads from git). A baseline an older pb wrote with no such check, one past a green point, one with a merge
// since, or a judge that did not say, excuses nothing (live, 2026-12-17: Mend 5 of PR 159 had a baseline with no check,
// past two base merges, and its failing suite passed; Mends 3 and 4 had theirs on the conflicted merge).
const excusing = (baseline, facts) => Array.isArray(baseline?.runs) && baseline.greenBefore === null && facts?.mergedSince === false;

// The unit's green point a baseline is judged from: the newest passing suite (suites: { passed, head }, a task end's or a
// take-in's) HEAD holds, when HEAD holds a base merge (merges: shas) it does not hold; else null. holds(sha, of): sha is
// under of.
export function greenBefore({ suites, merges, holds }) {
  const greens = (suites ?? []).filter((suite) => suiteGreen(suite) && typeof suite.head === "string" && holds(suite.head, "HEAD"));
  const newest = greens.find((suite) => greens.every((other) => holds(other.head, suite.head)));
  if (newest === undefined) return null;
  return (merges ?? []).some((sha) => !holds(sha, newest.head)) ? newest.head : null;
}

// The tests a run names failing, a wrapping runner's inner ones too (pytest running the JS suite names one outer test for
// every JS failure: its nested lines tell which).
const namedFailures = (run) => [...(run.failures ?? []), ...(run.nested ?? [])];

// A failing run the baseline excuses: the same check failed at baseline too, and every test it names failed then. A run
// that names no failing test (it could not start, or its runner's output is not read) is excused only when its baseline
// run named none either and exited the same way: a broken runner, still broken the same way.
function excused(run, baseRun) {
  if (baseRun === undefined || !failed(baseRun)) return false;
  const now = namedFailures(run);
  const then = namedFailures(baseRun);
  if (now.length === 0) return then.length === 0 && baseRun.exitCode === run.exitCode && baseRun.timedOut === run.timedOut;
  return now.every((line) => then.includes(line));
}

// The baseline as a task's full suite judges by it: its tests only. A task ends only when every check pb knows is green: a
// lint, format or type check is pb's to fix (the project's fix_commands, then the build), so no baseline excuses one there.
export const testsOnly = (baseline) => (Array.isArray(baseline?.runs) ? { ...baseline, runs: baseline.runs.filter(({ runner }) => runner !== LINT_RUNNER) } : baseline);

// Whether the task's baseline excuses a failing run: the same check failed the same way before the task.
export const excusedByBaseline = (run, baseline, facts) => excusing(baseline, facts) && excused(run, baseline.runs.find((each) => runKey(each) === runKey(run)));

// The failures a baseline excuses, per check: broken when the check names no failing test (it could not run any).
const preexistingRow = (run) => ({ runner: runKey(run), failures: run.failures ?? [], ...(run.nested?.length > 0 ? { nested: run.nested } : {}), broken: namedFailures(run).length === 0 });

// The baseline's own failing checks, as the report and the question list them.
export const baselineFailures = (baseline, facts) => (excusing(baseline, facts) ? baseline.runs.filter(failed).map(preexistingRow) : []);

// A full-suite record judged against the task's baseline: it passes when every failing run is excused, and lists the
// excused ones, so the human still sees them. A failing run nothing excuses fails it, whatever it said before. A run whose
// named failing tests fail on a program not on PATH (facts.found; env-guard.mjs, RED and GREEN's question) is the machine's.
export function judgedRecord(record, baseline, facts) {
  const failing = record.runs.filter(failed);
  const machine = (run) => namedFailures(run).length > 0 && missingPrograms(run.excerpt, facts?.found ?? (() => true)).length > 0;
  const kept = failing.filter((run) => machine(run) || (excusing(baseline, facts) && excused(run, baseline.runs.find((each) => runKey(each) === runKey(run)))));
  if (kept.length === 0) return failing.length > 0 && record.passed !== false ? { ...record, passed: false } : record;
  return { ...record, passed: kept.length === failing.length, preexisting: kept.map(preexistingRow) };
}

// Whether a recorded full suite is green: it says passed, and every failing run in it is one it excused (listed in its
// preexisting with every test it names, or as broken). A unit's summary of a suite ({ passed, head }, no runs) was judged
// green when it was written. Every reader of a suite's verdict reads it here, never its passed field.
export function suiteGreen(record) {
  if (record === null || typeof record !== "object" || record.passed !== true) return false;
  if (!Array.isArray(record.runs)) return true;
  const rows = new Map((record.preexisting ?? []).map((row) => [row.runner, row]));
  return record.runs.filter(failed).every((run) => {
    const row = rows.get(runKey(run));
    const now = namedFailures(run);
    return row !== undefined && (now.length === 0 ? row.broken === true : now.every((line) => namedFailures(row).includes(line)));
  });
}

// A recorded suite that is there and not green. No suite is not a red one.
export const suiteRed = (record) => record !== null && typeof record === "object" && !suiteGreen(record);
