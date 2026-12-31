// A check red at a stage's start (the test suite, a type check, a lint, a format or a build check, each a run of pb's full
// run). pb's own commit that turned a check red is never the human's problem first: pb names the commit and mends it (a
// revert or a fixer handed the error); what that leaves red goes to the build, in words that name the check, its error,
// the commit and whether it was pb's own. Live: a review fix broke a test fixture's types; the next start stopped on it, ran three times
// the same way, and asked "the build left a test failing". Pure, so the CLI, the mod and the tests share one rule.
import { runKey } from "./baseline.mjs";
import { failureSignature } from "./failure-signature.mjs";
import { pbCommand } from "./verbs.mjs";

// How much of a check's error a question shows: enough to say what failed. The whole output is in the report.
export const CHECK_EXCERPT_MAX = 300;
// How many red checks a question names before it counts the rest.
const CHECKS_SHOWN = 2;
// How many commits a question names before it counts the rest.
const COMMITS_SHOWN = 5;

const failed = ({ exitCode, timedOut }) => exitCode !== 0 || timedOut === true;
const commandOf = (run) => (Array.isArray(run.argv) && run.argv.length > 0 ? run.argv.join(" ") : String(run.runner ?? "a check"));

// A check's error, short: its lines joined on one line, cut after an ellipsis to their end, where a check says why it failed.
export function checkExcerpt(text, max = CHECK_EXCERPT_MAX) {
  const line = String(text ?? "").split("\n").map((part) => part.trim()).filter(Boolean).join(" / ");
  return line.length <= max ? line : `…${line.slice(1 - max).trimStart()}`;
}

// The failing runs of a full run (the ones that count: the caller leaves out what the task's baseline excused), as
// { key, command, excerpt, signature }.
export const redChecks = (runs) => (Array.isArray(runs) ? runs : []).filter(failed).map((run) => ({
  key: runKey(run),
  command: commandOf(run),
  excerpt: String(run.excerpt ?? ""),
  signature: failureSignature({ exitCodes: [run.exitCode], timedOut: run.timedOut === true, excerpt: run.excerpt }),
}));

// Which checks failed and how, so two reds can be told the same: line numbers, times and ids do not count.
export const redSignature = (checks) => JSON.stringify(checks.map(({ key, signature }) => [key, signature]).sort());

// The commit that turned the check red. since: the commits after the newest HEAD every red check last passed at, oldest
// first, each { sha, subject }, or null when pb has no record of one passing; pbCommits: the commits pb made in this task
// (the ledger's commits); checkpoints: the ledger's, which say which step made each. One commit is named; several are
// listed, pb's own only when every one is.
export function redCause({ since, pbCommits = [], checkpoints = [] }) {
  if (!Array.isArray(since) || since.length === 0) return { known: false, own: false, commit: null, commits: [] };
  const own = new Set(pbCommits);
  const named = since.map(({ sha, subject }) => {
    const record = checkpoints.findLast((checkpoint) => checkpoint.sha === sha);
    return { sha, subject: String(subject ?? ""), step: record?.step ?? null, key: record?.key ?? null };
  });
  return { known: true, own: named.every(({ sha }) => own.has(sha)), commit: named.length === 1 ? named[0] : null, commits: named };
}

// What pb does before it asks, the safer way for the case:
//   revert: pb's lone review fix, still HEAD. A revert puts back exactly the tree every check last passed on, and loses
//     only a review's improvement, which the review that follows finds again. No agent is spent.
//   fix: any other commit of pb's own (a build step, a refactoring, several commits, a fix with commits on top): a revert
//     would undo the task's work, or the commits after it. A fixer is handed the check's error first, and its fix is kept
//     only when every check passes.
//   build: a commit that is not pb's own, or a cause pb cannot name: the build is sent back to mend it.
// mend: the task is a Mend (a base merge's conflicts, or a suite a merge left red), which brings no behaviour a failing
// test could be written for, so whatever commit turned it red goes to the fixer first, and the safety net judges the fix
// (live: a Mend whose merge left only a type check red went to the build, which had no test to write, and stopped).
export function mendChoice({ cause, head, mend = false }) {
  if (!cause?.known || !cause.own) return mend ? "fix" : "build";
  return cause.commit !== null && cause.commit.step === "fix" && cause.commit.sha === head ? "revert" : "fix";
}

// Whether a start red the same way at the same HEAD was already seen at this stage: running it again changes nothing.
export const sameRedStart = (starts, { stage, head, signature }) => (Array.isArray(starts) ? starts : []).some((start) => start.stage === stage && start.head === head && start.signature === signature);

const short = (sha) => String(sha ?? "").slice(0, 7);
const STEP_WORDS = { fix: "review fix", "refactor-step": "refactoring step", refactor: "refactoring", red: "build step", green: "build step", placeholders: "build step", cut: "test cut", docs: "docs update", config: "config change", mend: "mend" };
const stepWord = (step) => STEP_WORDS[step] ?? "commit";

function causeText({ known, own, commit, commits }) {
  if (!known) return "pb has no record of it passing in this task, so it cannot name the commit that turned it red, nor say whether that commit was pb's own.";
  if (commit !== null) return `It turned red at commit ${short(commit.sha)} ("${commit.subject}"), ${own ? `pb's own ${stepWord(commit.step)} in this task` : "a commit that is not pb's own"}.`;
  const shown = commits.slice(0, COMMITS_SHOWN).map(({ sha }) => short(sha)).join(", ") + (commits.length > COMMITS_SHOWN ? `, and ${commits.length - COMMITS_SHOWN} more` : "");
  return `It turned red in one of the ${commits.length} commits since it last passed (${shown}), ${own ? "all pb's own in this task" : "not all of them pb's own"}.`;
}

// The one text every park caused by a red check uses: the check command, a short excerpt of its error, the commit that
// turned it red and whether that commit was pb's own.
export function checkRedText({ checks, cause }) {
  const named = checks.slice(0, CHECKS_SHOWN).map(({ command, excerpt }) => `\`${command}\` fails: ${checkExcerpt(excerpt) || "(no output)"}`);
  const more = checks.length > CHECKS_SHOWN ? [`and ${checks.length - CHECKS_SHOWN} more checks fail`] : [];
  return `${[...named, ...more].join("; ")}. ${causeText(cause)}`;
}

// Where each check last passed: a passing run records the HEAD it passed at, under its run key. A whole run (the full
// suite, the baseline) speaks for every runner; a step's narrow run speaks only for the whole checks a whole run already
// named (a lint_commands check it ran as is), since its test runs and its changed-files lint ran some files only.
export function withGreenChecks(greenAt, runs, head, { whole }) {
  const next = { ...(greenAt ?? {}) };
  for (const run of Array.isArray(runs) ? runs : []) {
    if (failed(run) || (!whole && (run.runner !== "lint" || !Object.hasOwn(next, runKey(run))))) continue;
    next[runKey(run)] = head;
  }
  return next;
}

// A red lint, format or type check with no fix_commands to run first: the build is told to propose them, so the next red
// one is pb's to fix mechanically. "" when there is nothing to propose.
export function fixProposal(runs, config) {
  if (config?.fix_commands !== undefined || !(Array.isArray(runs) ? runs : []).some((run) => run.runner === "lint" && failed(run))) return "";
  return `\ntest-config.json has no fix_commands. If a red check has a command that fixes it (a formatter in write mode, lint --fix), propose it: ${pbCommand("config propose")} test-config.json fix_commands '["<command>"]' --reason 'fix the mechanical checks before the full suite'`;
}
