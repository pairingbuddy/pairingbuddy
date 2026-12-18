// A change must never make the full suite run fewer tests unseen (live, plan task 132a, 2026-12-17: 43 ported test files
// landed outside the node runner's folder, the file that used to run them was deleted, and the task end, the safety net
// and publish all passed). The task's baseline keeps the suite's reach (which test files a runner takes, and which look
// like tests but none takes) and each run's test count; a full run is judged against both. The family, each a problem:
// - unreached: a test file the task added (or moved, or ported) where no configured runner reaches it;
// - lost: a test file a runner reached before the task that none reaches now (deleted, moved out, or the runner config
//   narrowed), and no reached file of the same name took its place;
// - count: the suite runs fewer tests than at the baseline (a wrapper that runs less than its folder holds shows only here).
// A loss or a fall is fine only when something the human approved in the task names the removal. Pure: pb records and judges with it alike.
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

// ---------- what the task states it removes ----------

const REMOVAL = /\b(?:remov\w*|delet\w*|drop\w*|retir\w*|cut)\b/i;
const MENTIONS_TESTS = /\btests?\b/i;
const tokensOf = (line) => line.split(/\s+/).map((word) => word.replace(/^[`'"(\[]+/, "").replace(/[`'")\],.:;!?]+$/, "")).filter(Boolean);
const baseName = (path) => path.split("/").at(-1);

// Whether a line names the file: its path, its name, a folder it is in (a word with a slash), or its extension.
function names(token, file) {
  if (token === file || token === baseName(file)) return true;
  if (token.includes("/")) return file.startsWith(`${token.replace(/\/+$/, "")}/`);
  return /^\.\w+$/.test(token) && file.endsWith(token);
}

// Whether the task states the removal of a file: one line both says remove (delete, drop, retire, cut) and names it.
export function statesRemoval(task, file) {
  return String(task ?? "").split("\n").some((line) => REMOVAL.test(line) && tokensOf(line).some((token) => names(token, file)));
}

// Whether the task states that tests go: a line that says remove and says tests.
const statesTestsRemoved = (task) => String(task ?? "").split("\n").some((line) => REMOVAL.test(line) && MENTIONS_TESTS.test(line));

// What the human approved in this task, as lines a removal is read from (live, 2026-12-18: a rework task's answer "remove
// the 6 stale tests" became a tidy-up issue naming the file, and the suite still failed as shrunk unseen). The task text,
// the human's answers in it included; each test issue of the tidy-up list, when the human approved it at G:scope or the
// task says tests go; and each test the human cut (pb human cut-test).
export function approvedText(task, { scope, cuts } = {}) {
  const text = String(task ?? "");
  const issues = scope?.approved === true || statesTestsRemoved(text) ? (scope?.issues ?? []) : [];
  const issueLines = issues.map(({ file, issue_type: type, description }) => `${type} ${file} ${description ?? ""}`.replace(/\s+/g, " "));
  return [text, ...issueLines, ...(cuts ?? []).map(({ selector }) => `cut ${selector?.test_file ?? ""}`)].join("\n");
}

// ---------- the judgment ----------

// A test file's name with its test marks taken off, so test_hook_rules.py and hook-rules.test.mjs are the same test.
const stemOf = (path) => baseName(path).toLowerCase().replace(/^test_/, "").replace(/(?:[._-](?:test|spec))?(?:\.[cm]?[jt]sx?|\.py|\.go|\.rb)$/, "").replace(/_test$/, "").replace(/_/g, "-");

const listed = (files) => files.slice(0, SHOWN).join(", ") + (files.length > SHOWN ? `, and ${files.length - SHOWN} more` : "");
const reachOf = (config) => Object.entries(config?.runners ?? {}).map(([id, runner]) => `${id} (${runner.test_directory}, ${runner.file_pattern ?? "the usual test names"})`).join("; ");

// The problems of a full run against the task's baseline, [] when the suite still runs all it ran. baseline: the task's
// baseline record ({ runs, reach }); runs: the full run's; reach: suiteReach now; task: the task text; approvals: the rest
// the human approved (approvedText); config: the runners now. A part the baseline did not record judges nothing.
export function shrinkProblems({ baseline, runs, reach, task, approvals, config }) {
  if (!Array.isArray(baseline?.runs)) return [];
  const approved = approvedText(task, approvals);
  const problems = [];
  const before = baseline.reach;
  let lostStated = false;
  if (before !== undefined && reach !== undefined) {
    // A baseline past a base merge on a green unit (baseline.mjs greenBefore) knows only the files of that green point: a
    // test file the merge brought where no runner reaches it is unreached for this task to settle.
    const from = baseline.greenReach ?? before;
    const known = new Set([...from.reached, ...from.unreached]);
    const unreached = reach.unreached.filter((file) => !known.has(file));
    if (unreached.length > 0) problems.push({ kind: "unreached", files: unreached, text: `${unreached.length} test ${unreached.length === 1 ? "file is" : "files are"} where no configured runner reaches ${unreached.length === 1 ? "it" : "them"}: ${listed(unreached)}. The runners reach: ${reachOf(config)}. Move them where a runner reaches them, or fix the file names` });
    const now = new Set(reach.reached);
    const newcomers = new Set(reach.reached.filter((file) => !before.reached.includes(file)).map(stemOf));
    const gone = before.reached.filter((file) => !now.has(file) && !newcomers.has(stemOf(file)));
    const unstated = gone.filter((file) => !statesRemoval(approved, file));
    lostStated = gone.length > 0 && unstated.length === 0;
    if (unstated.length > 0) {
      const still = new Set(reach.unreached);
      const shown = unstated.map((file) => (still.has(file) ? `${file} (still there, no runner reaches it)` : file));
      problems.push({ kind: "lost", files: unstated, text: `${unstated.length} test ${unstated.length === 1 ? "file" : "files"} a runner ran before the task ${unstated.length === 1 ? "is" : "are"} no longer run, and nothing the human approved in the task removes ${unstated.length === 1 ? "it" : "them"}:${listed(shown)}. Put ${unstated.length === 1 ? "it" : "them"} back where a runner reaches ${unstated.length === 1 ? "it" : "them"}, or port ${unstated.length === 1 ? "it" : "them"} to a file a runner reaches` });
    }
  }
  const then = countsByRunner(baseline.runs);
  const nowCounts = countsByRunner(runs);
  const runnersNow = new Set(Object.keys(config?.runners ?? {}));
  const readable = [...then.values()].every((n) => n !== null) && [...then.keys()].every((id) => !runnersNow.has(id) || (nowCounts.has(id) && nowCounts.get(id) !== null)) && [...nowCounts.values()].every((n) => n !== null);
  if (readable && then.size > 0) {
    const ids = [...new Set([...then.keys(), ...nowCounts.keys()])].sort();
    const total = (counts) => sum(ids.map((id) => counts.get(id) ?? 0));
    const [was, is] = [total(then), total(nowCounts)];
    if (is < was && !lostStated && !statesTestsRemoved(approved)) {
      const per = ids.map((id) => `${id} ${then.get(id) ?? 0} → ${nowCounts.get(id) ?? 0}`).join(", ");
      problems.push({ kind: "count", before: was, after: is, text: `the full suite runs fewer tests: ${was} tests before the task, ${is} now (${per}), and nothing the human approved in the task removes tests. Bring the missing tests back into the suite` });
    }
  }
  return problems;
}

// The problems in one text, for a refusal or a mend.
export const shrinkText = (problems) => `The suite shrank: ${problems.map(({ text }) => text).join("; ")}.`;

// A full record judged for a shrink: it does not pass, and keeps the problems as its evidence. Untouched with none.
export function judgedShrink(record, facts) {
  const problems = shrinkProblems({ ...facts, runs: record.runs });
  return problems.length === 0 ? record : { ...record, passed: false, shrink: problems };
}
