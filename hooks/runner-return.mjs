#!/usr/bin/env node
// Runner return: before a runner's StructuredOutput reaches its stage, puts pb's own record of the commands it ran in place
// of what the runner wrote (shared-node/call-results.mjs). The runner is a model and may relay pb's words short, changed,
// wrapped in its own, or not at all; the stage reads only what pb kept.
// Every other agent's return is where pb runs the commands that follow it, as it is returned: pb files it (hooks/tap.mjs),
// runs the commands that ride on it (judgingCommands: a checkpoint, a snapshot, a finish, a rollback) and puts pb's record
// of that call in the return as pb_call, so the stage spawns no runner agent for them. A runner took 16-28 s to wrap a pb
// step of 1-5 s. A stage's first call, which reads its args, runs the stage's opening commands the same way.
// Never blocks: every path exits 0, and a return the hook could not judge reaches its stage as it was, which then runs the
// step through a runner.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RUNNER_AGENT = "pairingbuddy:runner";
const PB = fileURLToPath(new URL("../cli/pb.mjs", import.meta.url));
const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const TAP = fileURLToPath(new URL("./tap.mjs", import.meta.url));
// Under this hook's own timeout (hooks.json), so a long suite says "still running" and the stage collects it after.
const JOB_WAIT_MS = "480000";

const answer = (updatedInput) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput } }));

const ledgerAt = (root) => JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));

// The commands run in order, each under the key, and stop at the first that does not exit 0, as a runner does.
function runUnder(root, key, commands) {
  for (const words of commands) {
    const run = spawnSync(process.execPath, [PB, ...words.split(" "), "--call", key], { cwd: root, stdio: "ignore", env: { ...process.env, PB_JOB_WAIT_MS: JOB_WAIT_MS } });
    if (run.status !== 0) break;
  }
}

// A stage's first call reads the args it runs on (workflows-src/shared/stage-steps.mjs pbStart): pb answers it here, from
// its own records, so the stage reaches pb's task, attempt and root whatever the session relayed to the Workflow call. The
// stage's opening commands (OPENING) run after the args, kept under the attempt pb runs (openingKey): each attempt runs
// them once, and a repeat of the same attempt's call reads what they printed.
async function stageArgsRecords(root, key, { OPENING, openingKey, readCallResults }) {
  const { stageArgs } = await import("../shared-node/stage-args.mjs");
  const ledger = ledgerAt(root);
  const opening = OPENING[ledger.stage?.name] ?? [];
  const doc = { ok: true, args: stageArgs(ledger, root, PLUGIN_ROOT), opening };
  const kept = openingKey(key, ledger.stage?.attempt);
  if (readCallResults(root, kept).length === 0) runUnder(root, kept, opening);
  return [{ words: ["stage", "args"], exitCode: 0, output: `${JSON.stringify(doc)}\n`, doc }, ...readCallResults(root, kept)];
}

// Once the session's pb build is not the build on disk, a stage launched anyway is handed no args and runs no opening
// command, so it does not start (shared-node/quiet-on-update.mjs): the record says the restart line. Null on the same build.
async function refusedArgs(root, sessionId) {
  const { refuseOnDrift } = await import("../shared-node/quiet-on-update.mjs");
  const words = refuseOnDrift({ sessionId, root });
  return words === null ? null : [{ words: ["stage", "args"], exitCode: 1, output: `${JSON.stringify({ ok: false, error: words })}\n`, doc: { ok: false, error: words } }];
}

// The commands that ride on a return, under its key. A key pb already answered under is not run again: the agent called
// StructuredOutput once more.
function judge(root, input, commands, { readCallResults }) {
  const key = input.tool_input.pb_key;
  const kept = readCallResults(root, key);
  if (kept.length > 0) return kept;
  spawnSync(process.execPath, [TAP], { cwd: root, input: JSON.stringify(input), stdio: ["pipe", "ignore", "ignore"] });
  runUnder(root, key, commands);
  return readCallResults(root, key);
}

// A return's own role, or a review fix, whose agent is the stage's fixer type.
const ownsKey = (agentType, pbKey) => {
  const role = pbKey.split(".")[1];
  return agentType === `pairingbuddy:${role}` || (role === "fix" && typeof agentType === "string" && agentType.startsWith("pairingbuddy:") && agentType !== RUNNER_AGENT);
};

try {
  const results = await import("../shared-node/call-results.mjs");
  const { asksStageArgs, judgingCommands, readCallResults, runnerReturn } = results;
  const { findSessionRoot } = await import("../shared-node/run-root.mjs");
  const input = JSON.parse(readFileSync(0, "utf8"));
  const toolInput = input.tool_input;
  const pbKey = toolInput?.pb_key;
  const root = input.tool_name === "StructuredOutput" && typeof pbKey === "string" ? findSessionRoot(input.cwd, input.session_id) : null;
  if (input.agent_type === RUNNER_AGENT && input.tool_name === "StructuredOutput" && typeof pbKey === "string") {
    const records = root === null ? [] : asksStageArgs(pbKey) ? ((await refusedArgs(root, input.session_id)) ?? (await stageArgsRecords(root, pbKey, results))) : readCallResults(root, pbKey);
    answer(runnerReturn(toolInput, records));
  } else if (root !== null && ownsKey(input.agent_type, pbKey)) {
    const commands = judgingCommands(pbKey, toolInput);
    if (commands.length > 0) {
      const { pb_call: _own, ...returned } = toolInput;
      answer({ ...returned, pb_call: { commands, ...runnerReturn({}, judge(root, { ...input, tool_input: returned }, commands, { readCallResults })) } });
    }
  }
} catch {
  // Without the hook's answer the stage sees no pb record and runs the step again.
}
process.exit(0);
