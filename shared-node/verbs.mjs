// The D5 verb table: every pb verb and the one caller class that owns it, and the ! lines a human types.
// Node built-ins only.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { shellWord } from "./shell-word.mjs";
import { doorChoice, doorLine, shellSplit } from "./human-door.mjs";
import { isBranchWork } from "./plan-base.mjs";

const CLI_PATH = fileURLToPath(new URL("../cli/pb.mjs", import.meta.url));

export const VERB_CLASSES = {
  runner: ["test", "checkpoint", "stage finish", "stage stop", "stage back", "tdd state", "tdd carry", "tdd recheck", "tdd skip", "refactor state", "spike state", "spike write", "snapshot", "artifact check", "pr lint", "rollback"],
  main: ["unit open", "unit fix", "unit status", "unit rebase", "unit merge", "unit park", "unit rework", "unit switch", "unit drop", "run open", "run retask", "run end", "stage report", "stage fail", "stage release", "gate eval", "gate withdraw", "task end", "spike setup", "plan next", "plan new", "plan list", "plan slices", "question settle", "question add", "config propose", "checks", "final-check", "guidance record", "publish", "pr refresh", "status", "git doctor"],
  // A planning agent asks the human itself, so it refreshes the plan's draft page before it asks. The main context may run
  // these too (gate-rules.mjs callerMayRun), to open the plan when the human asks.
  subagent: ["plan draft"],
  human: ["human approve", "human watch", "human pause", "human resume", "human parked", "human abandon", "human accept", "human adopt", "human answer", "human reopen", "human cut-test", "human config", "human leak", "human ready", "human task", "human allow-folder", "human take-base", "human base"],
};

export { STAGE_STOP_REASONS, MISSING_ARTIFACT, COMMIT_FAILED, CONFIG_CANNOT_RUN, HUMAN_STOPPED, ATTEMPT_CAP, GATE_OFF, PB_CHANGED, PB_CRASH, CHECK_FAILED, TESTS_NOT_BUILT, BLOCKED, STOP_CODES } from "./stop-codes.mjs";

const ALL_VERBS = Object.values(VERB_CLASSES).flat();

// The verb that the words after `pb` name, or undefined. Verbs are one word or two, and the rest are its arguments.
export function matchVerb(words) {
  return [words.slice(0, 2).join(" "), words[0]].find((verb) => ALL_VERBS.includes(verb));
}

export const HELP_FLAGS = ["--help", "-h"];

// A line pb answers with usage alone and runs nothing for: help by itself, or a verb (or a verb's first word) followed by
// --help or -h and nothing else. The gate allows it with no prompt for the same reason.
export function isHelpLine(words) {
  if (words.length === 1) return [...HELP_FLAGS, "help"].includes(words[0]);
  return HELP_FLAGS.includes(words.at(-1)) && words.length === (matchVerb(words)?.split(" ").length ?? 1) + 1;
}

export function classOf(verb) {
  return Object.keys(VERB_CLASSES).find((name) => VERB_CLASSES[name].includes(verb));
}

// The project's own pb: a shim at <root>/.pairingbuddy/bin/pb that runs this plugin's CLI from the root, so the line a human
// types is short (a line holding the root's and the plugin's absolute paths broke on paste). Its folder ignores itself, as
// run/ does, so the shim never shows as untracked, and it sits outside run/, whose every entry is run state.
export const SHIM_DIR = join(".pairingbuddy", "bin");
export const SHIM = join(SHIM_DIR, "pb");
const shimText = () => `#!/bin/sh
# Pairing Buddy's pb for this project, written by pb so the line a human types stays short. pb rewrites it.
cd "$(dirname "$0")/../.." || exit 1
exec node ${shellWord(CLI_PATH)} "$@"
`;

const shimPath = (root) => join(root, SHIM);
const holdsShim = (root) => {
  try {
    return readFileSync(shimPath(root), "utf8") === shimText();
  } catch {
    return false;
  }
};

// Writes the shim unless it already holds this plugin's line; pb run open calls it. Never throws: a failed write leaves the
// long line to stand in.
export function ensureShim(root) {
  if (holdsShim(root)) return;
  try {
    mkdirSync(join(root, SHIM_DIR), { recursive: true });
    writeFileSync(join(root, SHIM_DIR, ".gitignore"), "*\n");
    const temp = `${shimPath(root)}.${process.pid}.tmp`;
    writeFileSync(temp, shimText(), { mode: 0o755 });
    chmodSync(temp, 0o755);
    renameSync(temp, shimPath(root));
  } catch {
    // The long line stands in.
  }
}

// What a human types at the Claude prompt, which runs it from the project root: the shim when it runs this plugin's CLI,
// else the long line, whose cd makes it work from any cwd. Reads only, so a dry run that names a line writes nothing.
export const typedCommand = (root, words) => (holdsShim(root) ? `!${SHIM} ${words}` : `!cd ${shellWord(root)} && node ${shellWord(CLI_PATH)} ${words}`);

// What a model runs: `pb` is on no PATH.
export const pbCommand = (words) => `node ${shellWord(CLI_PATH)} ${words}`;

// The raw line a human could type for a pb human verb: kept on records and in the report only, as the fallback.
export const humanLine = (root, verb) => typedCommand(root, `human ${verb}`);

// Every pb human verb this process named to the human through the door, { text, line, label, argv }: pb keeps those its
// refusal names as the wait /pb-questions offers (cli/pb.mjs keepHumanWait).
export const handedLines = [];

// What pb's messages say for a pb human verb: the choice in /pb-questions that runs it (human-door.mjs), never the line.
export function humanCommand(root, verb) {
  const { label, argv } = doorChoice(shellSplit(verb));
  const text = doorLine(label, argv);
  handedLines.push({ text, line: humanLine(root, verb), label, argv });
  return text;
}

// The choice that records plan task title as done once the human did it themselves: it ticks the task's box.
export const taskDoneCommand = (root, plan, title) => humanCommand(root, `task done ${shellWord(/^Task\s+(\d+[a-z]?)\b/i.exec(title)?.[1] ?? title)} --plan ${shellWord(plan)}`);

// A [HUMAN] task asking for git branch work never waits on the human: pb does it once the plan names its base.
const branchWorkNote = (root, plan, title) => `\nGit branch work is pb's, not the human's. Write the line Base branch: <name> under the plan's title, and pb creates that branch from the trunk, merges the trunk into it and opens its pull request into the trunk, each once the human approves it in /pb-questions, which shows what it pushes and why. Units then open their pull requests into it. If the task also holds a step only a person can do (an outside system, access, a check), the human does that part; then the human picks ${humanCommand(root, `task skip ${shellWord(/^Task\s+(\d+[a-z]?)\b/i.exec(title)?.[1] ?? title)} ${shellWord("pb does the branch work")} --plan ${shellWord(plan)}`)}`;

// What the plan's picker (plan.mjs planStep) stopped on, in the one wording pb plan next and pb status --action give it.
export function planStopMessage(root, plan, { reason, unit, title, body }) {
  if (reason === "human") return `unit "${unit}"'s next task "${title}" is a human task: only a person does it, then picks ${taskDoneCommand(root, plan, title)} to tick its box. Nothing was written. Its steps:\n${body}${isBranchWork(title, body) ? branchWorkNote(root, plan, title) : ""}`;
  return `unit "${unit}" is done but not published. Nothing was written: publish it with ${pbCommand("run open --kind publish")}`;
}

export const shaMismatchRemedy = (message, root) => `${message}. Check the edit, then pick ${humanCommand(root, "accept")}`;
