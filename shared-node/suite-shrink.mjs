// A change must never make the full suite run fewer tests unseen (live, plan task 132a, 2026-12-17: 43 ported test files
// landed outside the node runner's folder, the file that used to run them was deleted, and the task end, the safety net
// and publish all passed). The task's baseline keeps the suite's reach (which test files a runner takes, and which look
// like tests but none takes) and each run's test count; a full run is judged against both. The intent is that nothing is
// lost, not that every file stays where it was:
// - unreached: a test file the task added (or moved, or ported) where no configured runner reaches it: red, no test in it
//   runs;
// - count: the suite runs fewer tests than at the baseline (a wrapper that runs less than its folder holds shows only here);
// - lost: a test file a runner reached before the task that none reaches now, named only when the count fell or cannot be
//   read. Tests moved, merged or renamed on purpose leave the count as it was, and that is no loss.
// A loss or a fall may be the task's own removal, which only the human can say: each is a doubt G:publish lists, and the
// human's answer there settles it. Pure: pb records and judges with it alike.
import { matchesGlob } from "./glob-match.mjs";
import { isTestFileOf } from "./test-run.mjs";

const LINT_RUNNER = "lint";
// How many files a message names before it says how many more.
const SHOWN = 10;

// The usual test file names, as test-run.mjs reads them for a runner with no file_pattern.
const USUAL_TEST_FILE = /(?:^|\/)(?:test_[^/]*\.py|[^/]*_test\.(?:py|go)|[^/]*\.(?:test|spec)\.[cm]?[jt]sx?)$/;
// Folders no test runner of the project's own is meant to reach.
const NOT_THE_PROJECTS = /(?:^|\/)(?:node_modules|\.[^/]+)\//;

// A file that looks like a test: a usual test name, or one a runner's file_pattern names.
function looksLikeTest(config, path) {
  if (NOT_THE_PROJECTS.test(path)) return false;
  if (USUAL_TEST_FILE.test(path)) return true;
  return Object.values(config?.runners ?? {}).some(({ file_pattern: pattern }) => typeof pattern === "string" && pattern !== "" && matchesGlob(pattern, path));
}

// The suite's reach over the repo's files: { reached, unreached }, each sorted.
export function suiteReach(config, files) {
  const takes = isTestFileOf(config);
  const reached = [];
  const unreached = [];
  for (const file of [...new Set(files)].sort()) {
    if (NOT_THE_PROJECTS.test(file)) continue;
    if (takes(file)) reached.push(file);
    else if (looksLikeTest(config, file)) unreached.push(file);
  }
  return { reached, unreached };
}

// ---------- the count ----------

const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);
const lastMatch = (text, pattern) => [...text.matchAll(pattern)].at(-1) ?? null;
const PYTEST_KINDS = /(\d+) (passed|failed|skipped|xfailed|xpassed)\b/g;

// How many tests a run ran, read off its runner's closing summary (node --test, TAP, pytest, jest, vitest); null when its
// output says none of these. A count kept on the run wins.
export function testCountOf(run) {
  if (typeof run?.count === "number") return run.count;
  const text = String(run?.excerpt ?? "");
  const node = lastMatch(text, /^(?:ℹ|#) tests (\d+)\s*$/gm);
  if (node !== null) return Number(node[1]);
  const jest = lastMatch(text, /^\s*Tests:.*?(\d+) total/gm);
  if (jest !== null) return Number(jest[1]);
  const vitest = lastMatch(text, /^\s*Tests\s+.*\((\d+)\)\s*$/gm);
  if (vitest !== null) return Number(vitest[1]);
  const pytest = lastMatch(text, /^=+ (.*\b(?:passed|failed|skipped|xfailed|xpassed)\b.*) in [\d.]+s.*=+\s*$/gm) ?? lastMatch(text, /^=+ (.*\b(?:passed|failed|skipped|xfailed|xpassed)\b.*) =+\s*$/gm);
  if (pytest !== null) return sum([...pytest[1].matchAll(PYTEST_KINDS)].map(([, n]) => Number(n)));
  return null;
}

// Each test runner's count, summed over its runs; null for a runner whose count a run does not say.
function countsByRunner(runs) {
  const counts = new Map();
  for (const run of runs ?? []) {
    if (run.runner === LINT_RUNNER) continue;
    const count = testCountOf(run);
    const known = counts.has(run.runner) ? counts.get(run.runner) : 0;
    counts.set(run.runner, known === null || count === null ? null : known + count);
  }
  return counts;
}

// ---------- the judgment ----------

const listed = (files) => files.slice(0, SHOWN).join(", ") + (files.length > SHOWN ? `, and ${files.length - SHOWN} more` : "");
const reachOf = (config) => Object.entries(config?.runners ?? {}).map(([id, runner]) => `${id} (${runner.test_directory}, ${runner.file_pattern ?? "the usual test names"})`).join("; ");

// What a full run left out against the task's baseline, [] when the suite still runs all it ran. baseline: the task's
// baseline record ({ runs, reach }); runs: the full run's; reach: suiteReach now; cuts: the tests the human cut, whose own
// file and count are theirs to lose; config: the runners now. A part the baseline did not record (no reach, a count a run
// does not say) judges nothing. Each is { kind: "unreached" | "lost" | "count", text }.
export function shrinkProblems({ baseline, runs, reach, cuts = [], config }) {
  if (!Array.isArray(baseline?.runs)) return [];
  const problems = [];
  const count = countFall(baseline.runs, runs, cuts, config);
  const before = baseline.reach;
  if (before !== undefined && reach !== undefined) {
    // A baseline past a base merge on a green unit (baseline.mjs greenBefore) knows only the files of that green point: a
    // test file the merge brought where no runner reaches it is unreached for this task to settle.
    const from = baseline.greenReach ?? before;
    const known = new Set([...from.reached, ...from.unreached]);
    const unreached = reach.unreached.filter((file) => !known.has(file));
    if (unreached.length > 0) problems.push({ kind: "unreached", files: unreached, text: `${unreached.length} test ${unreached.length === 1 ? "file is" : "files are"} where no configured runner reaches ${unreached.length === 1 ? "it" : "them"}: ${listed(unreached)}. The runners reach: ${reachOf(config)}. Move them where a runner reaches them, or fix the file names` });
    const now = new Set(reach.reached);
    const cutFiles = new Set(cuts.map(({ selector }) => selector?.test_file));
    // Files gone while the count holds were moved, merged or renamed: no loss.
    const gone = count === null ? [] : before.reached.filter((file) => !now.has(file) && !cutFiles.has(file));
    if (gone.length > 0) {
      const still = new Set(reach.unreached);
      const shown = gone.map((file) => (still.has(file) ? `${file} (still there, no runner reaches it)` : file));
      problems.push({ kind: "lost", files: gone, text: `${gone.length} test ${gone.length === 1 ? "file" : "files"} a runner ran before the task ${gone.length === 1 ? "is" : "are"} no longer run: ${listed(shown)}` });
    }
  }
  if (count) problems.push(count);
  return problems;
}

// The one check of the intent, nothing lost: the count problem when the suite runs fewer tests than at the baseline (less
// the human's cuts), null when it runs as many, undefined when a run does not say its count.
function countFall(baselineRuns, runs, cuts, config) {
  const then = countsByRunner(baselineRuns);
  const nowCounts = countsByRunner(runs);
  const runnersNow = new Set(Object.keys(config?.runners ?? {}));
  const readable = [...then.values()].every((n) => n !== null) && [...then.keys()].every((id) => !runnersNow.has(id) || (nowCounts.has(id) && nowCounts.get(id) !== null)) && [...nowCounts.values()].every((n) => n !== null);
  if (!readable || then.size === 0) return undefined;
  const ids = [...new Set([...then.keys(), ...nowCounts.keys()])].sort();
  const total = (counts) => sum(ids.map((id) => counts.get(id) ?? 0));
  const [was, is] = [total(then), total(nowCounts)];
  if (is >= was - cuts.length) return null;
  const per = ids.map((id) => `${id} ${then.get(id) ?? 0} → ${nowCounts.get(id) ?? 0}`).join(", ");
  return { kind: "count", before: was, after: is, text: `the suite runs ${was - is} fewer tests: ${was} before the task, ${is} now (${per})` };
}

// The problems in one text, for a refusal or a mend.
export const shrinkText = (problems) => `The suite shrank: ${problems.map(({ text }) => text).join("; ")}.`;

// The doubt G:publish lists for what a suite lost, which the human's answer there settles.
export const shrankDoubt = (shrank) => `${[...shrank].sort((a, b) => (b.kind === "count") - (a.kind === "count")).map(({ text }) => text).join("; ")}. Did the task mean to remove these tests?`;

// A full record judged against the task's baseline. A test file no runner reaches fails it, with the problems as its
// evidence (shrink); a lost file or a lower count leaves it as it was, kept beside it (shrank) as a doubt for G:publish.
// Untouched with none.
export function judgedShrink(record, facts) {
  const problems = shrinkProblems({ ...facts, runs: record.runs });
  const shrink = problems.filter(({ kind }) => kind === "unreached");
  const shrank = problems.filter(({ kind }) => kind !== "unreached");
  if (problems.length === 0) return record;
  return { ...record, ...(shrink.length > 0 ? { passed: false, shrink } : {}), ...(shrank.length > 0 ? { shrank } : {}) };
}
