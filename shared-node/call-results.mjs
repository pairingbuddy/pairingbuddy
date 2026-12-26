// What each runner call printed, kept by pb itself, so a stage reads pb's own words and never the runner's copy of them.
// The runner is a model: it has relayed pb's JSON short, changed, or not at all (live safety net, 2026-12-04). A stage
// gives every command a trailing `--call <key>`, pb appends what that command printed and how it exited to
// .pairingbuddy/run/task/results/<key>.json, and the runner-return hook (hooks/runner-return.mjs) replaces the runner's
// return with those records before the stage sees it. Hooks import this, so it uses only built-ins and never calls git.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { STAGE_ARGS_ITEM, parseKey } from "./keys.mjs";

export const CALL_FLAG = "--call";

// A stage key's characters: anything else is no call, and stays among the verb's words for the verb to refuse.
const CALL_KEY = /^[a-z0-9][a-z0-9_.-]{0,255}$/;
const CALL_SUFFIX = / --call [a-z0-9][a-z0-9_.-]{0,255}$/;

// The call a command line names with its trailing `--call <key>`, and the verb's own words without it.
export function splitCall(argv) {
  const key = argv.at(-1);
  if (argv.length >= 2 && argv.at(-2) === CALL_FLAG && CALL_KEY.test(key)) return { key, words: argv.slice(0, -2) };
  return { key: null, words: argv };
}

// A command line as the gate knows it: without the call suffix a stage adds.
export const withoutCall = (command) => command.replace(CALL_SUFFIX, "");

const resultsPath = (root, key) => join(root, ".pairingbuddy", "run", "task", "results", `${key}.json`);

// The JSON document a command printed: pb prints at most one, on a line of its own, last. Plain text and refusals print none.
export function printedDoc(output) {
  const lines = String(output ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== "");
  try {
    const doc = JSON.parse(lines.at(-1) ?? "");
    return doc !== null && typeof doc === "object" && !Array.isArray(doc) ? doc : null;
  } catch {
    return null;
  }
}

export function readCallResults(root, key) {
  const path = resultsPath(root, key);
  if (!existsSync(path)) return [];
  try {
    const records = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(records) ? records : [];
  } catch {
    return [];
  }
}

// One more command under the key, after those already run: written whole or not at all.
export function appendCallResult(root, key, { words, exitCode, output }) {
  const path = resultsPath(root, key);
  mkdirSync(join(root, ".pairingbuddy", "run", "task", "results"), { recursive: true });
  const records = [...readCallResults(root, key), { words, exitCode, output, doc: printedDoc(output) }];
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(records));
  renameSync(temp, path);
}

const STILL_RUNNING_EXIT = 75;
const sameWords = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((word, i) => word === b[i]);

// One record per command of the call: the same words run again after pb said "still running" (exit 75) are that command
// waited on once more, not a second command, so its newest answer stands in for the earlier one (live T8a, 2026-12-12).
function commandAnswers(records) {
  const answers = [];
  for (const record of records) {
    const last = answers.at(-1);
    if (last !== undefined && last.exitCode === STILL_RUNNING_EXIT && sameWords(last.words, record.words)) answers[answers.length - 1] = record;
    else answers.push(record);
  }
  return answers;
}

// The runner's return as the stage reads it: pb's records in place of whatever the runner wrote. pb_ran counts the
// commands pb answered, pb_docs holds each one's document (null for a refusal), and cli_exit_code and cli_output are the
// last command's exit and every command's words, in order. With no record pb never answered: exit -1, no words.
export function runnerReturn(toolInput, records) {
  const answers = commandAnswers(records);
  return {
    ...toolInput,
    cli_exit_code: records.length === 0 ? -1 : records.at(-1).exitCode,
    cli_output: records.map((record) => record.output).join(""),
    pb_ran: answers.length,
    pb_docs: answers.map((record) => record.doc ?? null),
  };
}

// What pb runs as an agent returns, so no runner agent wraps a command (a runner took 16-28 s to wrap a pb step of 1-5 s).
// Every command a stage runs rides on the agent before it: the hook runs them under the return's key and puts pb's
// record in the return (pb_call), and the stage reads that as the step's answer. What rides is read from the return's key
// and, where the step depends on it, the return itself:
// - a build agent's checkpoint (code-tdd, refactor-apply; a role's return with no test id is a mend), and a review fix's
//   in a stage whose fixes are commits;
// - the snapshot after the classifier, the scenarios and the PR draft (the draft's lint with it), the docs step with the
//   full suite and the stage's finish after the docs update, the PR lint after a redraft;
// - the build's finish after a coverage check that found no gap;
// - the rollback of a fix its course check did not find better (a missed finding of several is the stage's to judge).
// The stage's opening commands ride on its first call, which reads its args (OPENING). A return no rule names runs
// nothing, and its stage runs what it needs through a runner.
const JUDGED = {
  "code-tdd": { "create-test-placeholders": "placeholders", "implement-tests": "red", "implement-code": "green" },
  "code-refactor-apply": { "refactor-tests": "refactor-step", "refactor-code": "refactor-step" },
};
const MENDS = ["implement-tests", "implement-code"];
// The stages whose review fixes are commits: pb's checkpoint judges each fix, and a rollback undoes a commit.
const COMMIT_FIX_STAGES = ["code-safety-net"];
const AFTER = {
  intake: { "classify-task": () => ["snapshot"] },
  "code-scenarios": { "enumerate-scenarios-and-test-cases": () => ["snapshot"] },
  "pr-draft": { "draft-pull-request": () => ["snapshot", "pr lint"], fix: () => ["pr lint"] },
  "code-safety-net": { "update-documentation": (pbKey) => [`checkpoint --step docs --from ${pbKey}`, "test --full", "stage finish"] },
  "code-tdd": { "verify-test-coverage": (_pbKey, returned) => (Array.isArray(returned?.gaps) && returned.gaps.every(isFullEnvGap) ? ["stage finish"] : []) },
};
// A gap a full-env test covers is no work for the build: task end settles it (edge-behaviour.mjs withFullEnvCover).
const isFullEnvGap = (gap) => gap?.full_env_test !== undefined && gap.full_env_test !== null;
// The commands a stage runs first, on the call that reads its args.
export const OPENING = { intake: ["test --baseline"], "code-tdd": ["tdd state"], "code-safety-net": ["test --full", "snapshot"] };

// A stage's first call, which reads the args the stage runs on: the runner-return hook answers it itself.
export function asksStageArgs(pbKey) {
  try {
    return parseKey(pbKey).item === STAGE_ARGS_ITEM;
  } catch {
    return false;
  }
}

// Where a stage's opening commands are kept: under its first call's key with the attempt pb runs. The stage cannot know its
// attempt before it reads its args, so that call always carries attempt 1; kept under it, a later attempt was handed
// attempt 1's records and ran nothing (live, 2026-12-25: three safety-net attempts each read attempt 1's red suite and
// stopped tests-red in seconds, never running it). A key that does not parse, or no attempt, is kept as asked.
export function openingKey(pbKey, attempt) {
  if (!Number.isInteger(attempt) || attempt < 1) return pbKey;
  try {
    const key = parseKey(pbKey);
    return `${key.stage}.${key.role}.${key.item ?? "-"}.r${key.round}.a${attempt}`;
  } catch {
    return pbKey;
  }
}

// The fix a course checker judged: the same item and round, under the fix role.
const fixKeyOf = (key) => `${key.stage}.fix.${key.item}.r${key.round}.a${key.attempt}`;

function rollbackOf(key, returned) {
  if (typeof returned?.verdict !== "string" || returned.verdict === "better" || returned.mistake === "missed-finding") return [];
  return [`rollback ${COMMIT_FIX_STAGES.includes(key.stage) ? "" : "--artifact "}--from ${fixKeyOf(key)}`];
}

// The commands that ride on a return, by its key and what it returned; [] when none do.
export function judgingCommands(pbKey, returned = {}) {
  let key;
  try {
    key = parseKey(pbKey);
  } catch {
    return [];
  }
  const step = JUDGED[key.stage]?.[key.role];
  if (step !== undefined) return [`checkpoint --step ${key.item === null && MENDS.includes(key.role) ? "mend" : step} --from ${pbKey}`];
  if (key.role === "fix" && COMMIT_FIX_STAGES.includes(key.stage)) return [`checkpoint --step fix --from ${pbKey}`];
  if (key.role === "course-checker") return rollbackOf(key, returned);
  return AFTER[key.stage]?.[key.role]?.(pbKey, returned) ?? [];
}
