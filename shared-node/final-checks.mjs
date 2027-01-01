// Final checks are pb's, never tests (live, a base-merge Mend, 2026-12-16): the full suite, lint and format run at every
// task's end, and a live smoke run is the human's. This holds the rules pb enforces at the build's steps, beside the one
// the scenarios step meets (finalCheckKind in handoffs.mjs): pure functions, no I/O.
import { finalCheckKind } from "./handoffs.mjs";
import { namePattern, ranCounts } from "./ran-tests.mjs";

export { FINAL_CHECK_CRITERION } from "./questions.mjs";

// The test rows whose test case only claims a final check passes: pb takes them off the task.
export const finalCheckRowIds = (rows) => (Array.isArray(rows) ? rows : []).filter((row) => finalCheckKind(row) !== null).map(({ test_id: id }) => id);

// The lines a change adds to a file, each as often as it adds it: before and after are the file's text, before null for a new file.
export function addedLines(before, after) {
  const left = new Map();
  for (const line of String(before ?? "").split("\n")) left.set(line, (left.get(line) ?? 0) + 1);
  const added = [];
  for (const line of String(after ?? "").split("\n")) {
    const count = left.get(line) ?? 0;
    if (count > 0) left.set(line, count - 1);
    else if (line !== "") added.push(line);
  }
  return added;
}

// ---------- a test that runs the project's own suite or lint ----------

// A call that starts a process, in the languages tests are written in.
const PROCESS_CALL = /\b(?:spawnSync|spawn|execFileSync|execFile|execSync|execa|exec|subprocess\.\w+|Popen|os\.system|system|Command::new|exec\.Command|Runtime\.getRuntime\(\)\.exec)\s*[(!]/g;
// How far after a process call its command can be, in characters.
const CALL_REACH = 300;
// Words that only start another program, so a check is found by its tool's own words with or without them.
const WRAPPERS = new Set(["uv", "run", "poetry", "pipenv", "npx", "pnpm", "yarn", "npm", "bunx", "exec", "bundle", "python", "python3", "-m"]);
const TAKES_VALUE = new Set(["--extra", "--with", "--group", "--project", "--directory"]);
const STRING_LITERAL = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;

const literalWords = (text) => [...text.matchAll(STRING_LITERAL)].flatMap((m) => (m[1] ?? m[2] ?? m[3]).split(/\s+/)).filter(Boolean);

// A command's own words: past its wrappers (uv run, npx, python -m) and before its first path.
function coreWords(command) {
  const words = String(command).split(/\s+/).filter(Boolean);
  let at = 0;
  while (at < words.length - 1 && (WRAPPERS.has(words[at]) || TAKES_VALUE.has(words[at - 1]) || TAKES_VALUE.has(words[at]))) at += 1;
  const rest = words.slice(at);
  const path = rest.findIndex((word, i) => i > 0 && !word.startsWith("-") && (word === "." || word.includes("/")));
  return path === -1 ? rest : rest.slice(0, path);
}

const indexOfRun = (words, run) => words.findIndex((_, i) => run.every((word, j) => words[i + j] === word));
// A word that names one test or file: the runner then runs that, not the suite.
const namesASelection = (word) => !word.startsWith("-") && (word.includes("/") || word.includes("::") || /\.\w+$/.test(word));

// Why a test's added lines run the project's own suite or a lint check from inside a test, or null when they do not. The
// runners' commands with no file or test named after them, and every lint command, are pb's final checks: a test that
// runs them runs the suite inside the suite. Only a command in reach of a process call counts, so a config that names one
// as data does not.
export function suiteSpawnProblem(text, config) {
  const runners = Object.values(config?.runners ?? {}).map((runner) => ({ words: coreWords(runner?.command ?? ""), whole: String(runner?.command ?? ""), selects: true }));
  const lints = (Array.isArray(config?.lint_commands) ? config.lint_commands : []).map((command) => ({ words: coreWords(command), whole: String(command), selects: false }));
  const commands = [...runners, ...lints].filter(({ words }) => words.length > 0);
  for (const call of String(text).matchAll(PROCESS_CALL)) {
    const words = literalWords(text.slice(call.index, call.index + CALL_REACH));
    for (const { words: run, whole, selects } of commands) {
      const at = indexOfRun(words, run);
      if (at === -1) continue;
      if (selects && words.slice(at + run.length).some(namesASelection)) continue;
      return `the test runs \`${whole}\`, the project's own ${selects ? "whole suite" : "lint or format check"}, from inside a test. That is a final check pb runs itself at the task's end, so it is no test: a test that runs the suite runs it inside the suite. Test the behaviour the task changes instead, and leave the suite, lint and format to pb`;
    }
  }
  return null;
}

// ---------- test weight ----------

// Why one test's run is too heavy for a step, or null (a timed-out run has its own refusal): over limitSeconds by the time its runner prints on a line naming it ("[12ms]", pytest's "1.20s call"), else, when the run's summary shows it ran that one test alone, by the run's wall time.
export function heavyTestProblem({ durationMs: wallMs, timedOut, excerpt = "" }, limitSeconds, { test_id: id, test_function: name = id }) {
  const printed = excerpt.split("\n").filter((line) => new RegExp(`(?<![\\w-])${namePattern(name)}(?![\\w-])`).test(line)).flatMap((line) => [...line.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)(ms|s)\b/g)]).map(([, n, unit]) => (unit === "ms" ? 1 : 1000) * n);
  const durationMs = printed.length > 0 ? Math.max(...printed) : [ranCounts(excerpt)].some((ran) => ran?.passed + ran?.failed === 1) ? wallMs : 0;
  if (timedOut === true || !(durationMs > limitSeconds * 1000)) return null;
  return `test ${id} took ${Math.round(durationMs / 1000)}s on its own, over the ${limitSeconds}s a single test may take (the runner's max_test_seconds in test-config.json). Make it a fast unit test: test the rule as a pure function, with no real repo, process or network set up per test, and keep at most one slower test for the wiring. Nothing was committed`;
}
