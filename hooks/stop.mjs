#!/usr/bin/env node
// Stop hook: with a run open and no stage really running, tells the model the next action, so a turn cannot end with
// nobody told. A stop or a stage that never started leaves the stage active with nothing coming, so both are told. The
// block form is the one probe P5 recorded reaching the model. It also continues the turn, so a block must never repeat:
// one next action is told once per session, however many turns pass, and only a changed action blocks again. Each
// session keeps its own notice, so one cannot erase what another was told. A chain of changing actions ends at
// MAX_CHAIN, which bounds a loop that a changing action would not. A session that does not own the run is told nothing,
// unless the run has no owner, and Solo is told nothing, because its own Plan Loop drives the stages.
// stop_hook_active cannot be the guard: it stays true down the chain, so it would leave a second stage untold.
// With no human (the auto policy, or claude -p) the one failure pattern decides (shared-node/auto-route.mjs autoTurnEnd):
// the end is blocked with the next step while work can move, and the loop guard ends a step told again and again.
// A failure stays silent for a session with a human; under auto it blocks with the way back (see the end). Built-ins only outside a run.
// A turn that ends while pb's own work runs in the background (background_tasks: a pb stage workflow, a shell running pb's
// CLI) is a wait in every mode: its completion starts the next turn, so the hook tells nothing (shared-node/background-wait.mjs).
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)));
const MAX_CHAIN = 25;

const noticePath = (taskDir, sessionId) => join(taskDir, `stop-notice-${encodeURIComponent(sessionId)}.json`);

function readNotice(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function writeNotice(path, notice) {
  try {
    writeFileSync(path, JSON.stringify(notice));
    return true;
  } catch {
    return false;
  }
}

// A fresh turn starts a new chain. With no notice written the next call could not tell it had told, so inside a chain
// an unwritable notice means silence, which leaves at most one block a turn. True tells (blocks the stop); false lets it
// through. A session with a human is told each action once: the same action again is theirs to act on.
function decide({ taskDir, action }, sessionId, inChain) {
  const path = noticePath(taskDir, sessionId);
  const prior = readNotice(path);
  const chain = inChain ? (prior?.chain ?? 0) + 1 : 1;
  if (chain > MAX_CHAIN || prior?.action === action) return false;
  return writeNotice(path, { action, chain }) || !inChain;
}

// The run keeps the stall, so the report can say the session stopped with a step to take and nobody to answer it. A unit
// open with no run has no ledger, so its stall goes to run/stall.json under where the unit is, and clears once it moves on;
// with no unit open, after a publish, it is kept as between units, until the next unit opens.
async function recordStall({ taskDir, action }, sessionId) {
  const ledgerPath = join(taskDir, "ledger.json");
  const stall = { action, at: new Date().toISOString(), session: sessionId };
  if (!existsSync(ledgerPath)) return recordUnitStall(taskDir, stall);
  const { updateLedger } = await import("../shared-node/ledger.mjs");
  // seq: the write that holds it, so the views read it as standing until a later write moves the run on.
  updateLedger(ledgerPath, (ledger) => ({ ...ledger, stalls: [...(ledger.stalls ?? []), { ...stall, seq: ledger.seq + 1 }] }));
}

async function recordUnitStall(runDir, stall) {
  const unitPath = join(runDir, "unit.json");
  const { BETWEEN_UNITS, UNIT_STALL_FILE, unitStallKey } = await import("../shared-node/stall.mjs");
  // No unit open: the stall is after a publish, before the plan's next unit opens.
  const unit = existsSync(unitPath) ? unitStallKey(JSON.parse(readFileSync(unitPath, "utf8"))) : BETWEEN_UNITS;
  writeFileSync(join(runDir, UNIT_STALL_FILE), JSON.stringify({ ...stall, unit }));
}

// The same test the gate and SessionStart use: the auto policy, or claude -p.
const noHumanAnswers = (payload) =>
  payload.permission_mode === "auto" || process.env.PAIRINGBUDDY_GATE_POLICY === "auto" || process.env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli";

// What a session with no human is told with the next step: its own doubt holds nothing up, since nobody would answer.
const NO_HUMAN_RULE = "No human answers in this session, so a turn that ends here waits for good. If you doubt the next step, set the doubt aside with pb question add --text and the question in single quotes (one with a single quote: write it under .pairingbuddy/run/input/ and pass --text-file <path>), then do the step anyway: pb's gates decide what needs the human. A stop pb names is not a doubt: at a [HUMAN] task, the plan done, or a line only the human types, do not file a question about it; report it and end the turn.";

// Under auto (docs/design/strict-at-the-edges.md, the top rule) the turn never ends while any work can move: every hold
// takes its automatic route (shared-node/auto-route.mjs), and the hook blocks the end with pb's next step every time, fresh
// turn or not. It lets the turn end only when pb shows nothing can go on, or no step is the session's (a stage is running,
// another session owns the run). The loop guard (shared-node/auto-loop.mjs): the same state told LOOP_LIMIT times is a
// loop, which sets the unit aside; told twice that many times, the end goes through and the run records the stall.
async function tellUnderAuto(payload, root) {
  const { readAutoRun } = await import("../shared-node/auto-read.mjs");
  const { noteTold } = await import("../shared-node/auto-loop.mjs");
  const { afterLoop, autoTurnEnd, workCanMove } = await import("../shared-node/auto-route.mjs");
  if (process.env.PAIRINGBUDDY_TEST_STOP_HOOK_THROW === "1") throw new Error("the Stop hook failed, as the test asked");
  const read = async () => readAutoRun(PLUGIN, root, payload.session_id);
  let run = await read();
  if (!workCanMove(run, payload.session_id)) return;
  let said = autoTurnEnd({ run, sessionId: payload.session_id, count: noteTold(root, run.action) });
  if (said === "reread") {
    run = await read();
    said = afterLoop(run, payload.session_id);
  }
  // The loop ends at the human's queue: the run keeps the stall, so the views say the session stopped on a step. With no
  // ledger, the stall is the unit's (or between units), kept in run/.
  if (said === "stall") {
    await recordStall({ ...run, taskDir: existsSync(join(run.taskDir, "ledger.json")) ? run.taskDir : join(root, ".pairingbuddy", "run") }, payload.session_id);
    return;
  }
  if (said !== "block") return;
  process.stdout.write(JSON.stringify({ decision: "block", reason: `Pairing Buddy run at ${root}. ${NO_HUMAN_RULE} ${run.action}` }));
}

// The turn ends: this session announces itself to the control session as done and ready for the next task.
async function announceDone(payload) {
  try {
    const { announce, writeRecord, readRecords, sessionGoal } = await import("../shared-node/control-session.mjs");
    const { homedir } = await import("node:os");
    const dir = join(homedir(), ".pairingbuddy", "control", "records");
    // A session whose question is still open is waiting for an answer, not done.
    if (readRecords({ dir }).some((r) => r.session_id === String(payload.session_id) && r.state === "asking")) return;
    const record = announce({ session_id: String(payload.session_id), goal: sessionGoal({ cwd: payload.cwd }), state: "done", now: new Date().toISOString() });
    writeRecord({ dir, record });
  } catch {
    // announcing is best effort: the session's own pane still asks
  }
}

// A task or answer the control session routed to this session continues the turn with its text, and the session announces working.
async function continueWithRoutedTask(payload) {
  // A claude -p session has no human's session to take the entry: it stays in the inbox.
  if (process.env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli") return false;
  try {
    const { announce, writeRecord, takeInbox, sessionGoal } = await import("../shared-node/control-session.mjs");
    const { homedir } = await import("node:os");
    const controlDir = join(homedir(), ".pairingbuddy", "control");
    const tasks = takeInbox({ inboxDir: join(controlDir, "inbox"), session_id: String(payload.session_id) }).filter((entry) => typeof (entry.task ?? entry.text) === "string");
    if (tasks.length === 0) return false;
    const record = announce({ session_id: String(payload.session_id), goal: sessionGoal({ cwd: payload.cwd }), state: "working", now: new Date().toISOString() });
    writeRecord({ dir: join(controlDir, "records"), record });
    process.stdout.write(JSON.stringify({ decision: "block", reason: tasks.map((entry) => entry.task ?? entry.text).join("\n") }));
    return true;
  } catch {
    return false;
  }
}

async function tellNextAction() {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  // pb's own work still running in the background starts the next turn when it ends: the turn ends as a wait, not as done.
  const { pbWorkInFlight } = await import("../shared-node/background-wait.mjs");
  if (pbWorkInFlight(payload.background_tasks).length > 0) return;
  if (await continueWithRoutedTask(payload)) return;
  await announceDone(payload);
  const cwd = typeof payload.cwd === "string" && isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
  const { findSessionHome, findSessionRoot } = await import("../shared-node/run-root.mjs");
  // With no run and no unit open there is no run root: with no human, the repo the session published from may still have
  // the plan's next unit for it.
  const root = findSessionRoot(cwd, payload.session_id) ?? (noHumanAnswers(payload) ? findSessionHome(cwd, payload.session_id) : null);
  if (root === null) return;
  if (noHumanAnswers(payload)) {
    autoPayload = payload;
    return tellUnderAuto(payload, root);
  }
  const { readRun } = await import("../shared-node/next-action.mjs");
  const { forSession } = await import("../shared-node/auto-route.mjs");
  const run = readRun(PLUGIN, root);
  if (!forSession(run, payload.session_id)) return;
  if (!decide(run, payload.session_id, payload.stop_hook_active === true)) return;
  process.stdout.write(JSON.stringify({ decision: "block", reason: `Pairing Buddy run at ${root}. ${run.action}` }));
}

// A hook that keeps failing blocks at most FAILED_BLOCKS times in a row per session (shared-node/auto-route.mjs), so its own
// bug cannot loop a night. A count that cannot be kept blocks no more: an unbounded block is the loop the cap prevents.
async function failedBlocksLeft(sessionId) {
  try {
    const { failedBlockMayGo } = await import("../shared-node/auto-route.mjs");
    const path = join(tmpdir(), `pairingbuddy-stop-failed-${encodeURIComponent(String(sessionId))}.json`);
    const used = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")).used ?? 0) : 0;
    writeFileSync(path, JSON.stringify({ used: used + 1 }));
    return failedBlockMayGo(used);
  } catch {
    return false;
  }
}

function clearFailedBlocks(sessionId) {
  try {
    rmSync(join(tmpdir(), `pairingbuddy-stop-failed-${encodeURIComponent(String(sessionId))}.json`), { force: true });
  } catch {
    // nothing kept
  }
}

// Under auto a hook that fails must not let the turn end with work left: nobody would come back to it. It blocks once with
// the one step that always holds, reading pb's next step again. A session with a human loses nothing to silence.
let autoPayload = null;
try {
  if (process.env.PAIRINGBUDDY_SOLO !== "true") await tellNextAction();
  if (autoPayload !== null) clearFailedBlocks(autoPayload.session_id);
} catch (e) {
  if (autoPayload !== null && (await failedBlocksLeft(autoPayload.session_id))) {
    process.stdout.write(JSON.stringify({ decision: "block", reason: `Pairing Buddy's Stop hook failed (${String(e?.message ?? e).slice(0, 200)}), so it could not tell whether work is left. Run pb status --action (node ${PLUGIN}/cli/pb.mjs status --action) and do what it says; end the turn only when it says nothing can go on.` }));
  }
}
