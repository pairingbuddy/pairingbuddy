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

// The checkpoint step that judges each build agent's return, by stage and role: the hook runs it as the agent returns,
// so the stage spawns no runner agent for it. A role's return with no test id is a mend. A new feature's GREEN takes its
// cycle's snapshot in the same call, for the cycle's refactor. Any other return names nothing, and its stage runs its
// steps through a runner as before.
const JUDGED = {
  "code-tdd": { "create-test-placeholders": "placeholders", "implement-tests": "red", "implement-code": "green", "refactor-tests": "refactor", "refactor-code": "refactor" },
  "code-refactor-apply": { "refactor-tests": "refactor-step", "refactor-code": "refactor-step" },
};
const MENDS = ["implement-tests", "implement-code"];

// A stage's first call, which reads the args the stage runs on: the runner-return hook answers it itself.
export function asksStageArgs(pbKey) {
  try {
    return parseKey(pbKey).item === STAGE_ARGS_ITEM;
  } catch {
    return false;
  }
}

export function judgingCommands(pbKey, taskType = null) {
  let key;
  try {
    key = parseKey(pbKey);
  } catch {
    return [];
  }
  const step = JUDGED[key.stage]?.[key.role];
  if (step === undefined) return [];
  if (key.item === null && MENDS.includes(key.role)) return [`checkpoint --step mend --from ${pbKey}`];
  return [`checkpoint --step ${step} --from ${pbKey}`, ...(step === "green" && taskType === "new_feature" ? [`snapshot --cycle ${key.item}`] : [])];
}
