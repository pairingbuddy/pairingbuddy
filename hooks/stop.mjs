#!/usr/bin/env node
// Stop hook: with a run open and no stage really running, tells the model the next action, so a turn cannot end with
// nobody told. A stop or a stage that never started leaves the stage active with nothing coming, so both are told. The
// block form is the one probe P5 recorded reaching the model. It also continues the turn, so a block must never repeat:
// one next action is told once per session, however many turns pass, and only a changed action blocks again. Each
// session keeps its own notice, so one cannot erase what another was told. A chain of changing actions ends at
// MAX_CHAIN, which bounds a loop that a changing action would not. A session that does not own the run is told nothing,
// unless the run has no owner, and Solo is told nothing, because its own Plan Loop drives the stages.
// stop_hook_active cannot be the guard: it stays true down the chain, so it would leave a second stage untold.
// With no human, a session that stops on its own doubt in the chain a block started, while the next step is its own, is
// told again with the rule to set the doubt aside, at most MAX_REPEATS times; then the stop goes through and the run
// records the stall. A fresh turn on the same action stays silent, so a human typing in an auto session is never overridden.
// A failure stays silent for a session with a human; under auto it blocks with the way back (see the end). Built-ins only outside a run.
// A turn that ends while pb's own work runs in the background (background_tasks: a pb stage workflow, a shell running pb's
// CLI) is a wait in every mode: its completion starts the next turn, so the hook tells nothing (shared-node/background-wait.mjs).
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)));
const MAX_CHAIN = 25;
// With no human, a session that stops on its own doubt in the chain a block started is told again, at most this many times.
const MAX_REPEATS = 2;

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
// an unwritable notice means silence, which leaves at most one block a turn. "tell" blocks the stop; "stall" lets it
// through once the repeats a session with no human gets are spent, for the run to record; null lets it through.
function decide({ taskDir, action }, sessionId, inChain, repeatable) {
  const path = noticePath(taskDir, sessionId);
  const prior = readNotice(path);
  const chain = inChain ? (prior?.chain ?? 0) + 1 : 1;
  if (chain > MAX_CHAIN) return null;
  if (prior?.action === action) {
    const repeats = prior.repeats ?? 0;
    if (!repeatable || !inChain || prior.stalled === true) return null;
    if (repeats >= MAX_REPEATS) return writeNotice(path, { ...prior, chain, stalled: true }) ? "stall" : null;
    return writeNotice(path, { action, chain, repeats: repeats + 1 }) ? "tell" : null;
  }
  return writeNotice(path, { action, chain }) || !inChain ? "tell" : null;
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

const isForSession =({ running, action, owner }, sessionId) => !running && action !== null && (owner === null || owner === sessionId);

// The same test the gate and SessionStart use: the auto policy, or claude -p.
const noHumanAnswers = (payload) =>
  payload.permission_mode === "auto" || process.env.PAIRINGBUDDY_GATE_POLICY === "auto" || process.env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli";

// What a session with no human is told with the next step: its own doubt holds nothing up, since nobody would answer.
const NO_HUMAN_RULE = "No human answers in this session, so a turn that ends here waits for good. If you doubt the next step, set the doubt aside with pb question add --text and the question in single quotes, then do the step anyway: pb's gates decide what needs the human. A stop pb names is not a doubt: at a [HUMAN] task, the plan done, or a line only the human types, do not file a question about it; report it and end the turn.";

// Under auto (docs/design/strict-at-the-edges.md, the top rule) the turn never ends while any work can move: every hold
// takes its automatic route (shared-node/auto-route.mjs), and the hook blocks the end with pb's next step every time, fresh
// turn or not. It lets the turn end only when pb shows nothing can go on, or no step is the session's (a stage is running,
// another session owns the run). The loop guard (shared-node/auto-loop.mjs): the same state told LOOP_LIMIT times is a
// loop, which sets the unit aside; told twice that many times, the end goes through and the run records the stall.
async function tellUnderAuto(payload, root) {
  const { readAutoRun } = await import("../shared-node/auto-read.mjs");
  const { noteTold } = await import("../shared-node/auto-loop.mjs");
  const { LOOP_LIMIT } = await import("../shared-node/auto-route.mjs");
  if (process.env.PAIRINGBUDDY_TEST_STOP_HOOK_THROW === "1") throw new Error("the Stop hook failed, as the test asked");
  const read = async () => readAutoRun(PLUGIN, root, payload.session_id);
  let run = await read();
  if (!isForSession(run, payload.session_id) || run.humanHolds === true) return;
  const count = noteTold(root, run.action);
  if (count > 2 * LOOP_LIMIT) {
    await recordStall({ ...run, taskDir: existsSync(join(run.taskDir, "ledger.json")) ? run.taskDir : join(root, ".pairingbuddy", "run") }, payload.session_id);
    return;
  }
  if (count >= LOOP_LIMIT) {
    run = await read();
    if (!isForSession(run, payload.session_id)) return;
    // The loop ends at the human's queue: the run keeps the stall, so the views say the session stopped on a step.
    if (run.humanHolds === true) {
      // With no ledger, the stall is the unit's (or between units), kept in run/.
      const taskDir = existsSync(join(run.taskDir, "ledger.json")) ? run.taskDir : join(root, ".pairingbuddy", "run");
      await recordStall({ ...run, taskDir }, payload.session_id);
      return;
    }
  }
  process.stdout.write(JSON.stringify({ decision: "block", reason: `Pairing Buddy run at ${root}. ${NO_HUMAN_RULE} ${run.action}` }));
}

async function tellNextAction() {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  const cwd = typeof payload.cwd === "string" && isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
  const { findSessionHome, findSessionRoot } = await import("../shared-node/run-root.mjs");
  // With no run and no unit open there is no run root: with no human, the repo the session published from may still have
  // the plan's next unit for it.
  const root = findSessionRoot(cwd, payload.session_id) ?? (noHumanAnswers(payload) ? findSessionHome(cwd, payload.session_id) : null);
  if (root === null) return;
  // pb's own work still running in the background starts the next turn when it ends: the turn ends as a wait.
  const { pbWorkInFlight } = await import("../shared-node/background-wait.mjs");
  if (pbWorkInFlight(payload.background_tasks).length > 0) return;
  if (noHumanAnswers(payload)) {
    autoPayload = payload;
    return tellUnderAuto(payload, root);
  }
  const { readRun } = await import("../shared-node/next-action.mjs");
  const run = readRun(PLUGIN, root);
  // With no human, and nothing that only the human moves on, the next step is the session's to take whatever it doubts.
  const sessionsStep = noHumanAnswers(payload) && run.humanHolds !== true;
  if (!isForSession(run, payload.session_id)) return;
  const said = decide(run, payload.session_id, payload.stop_hook_active === true, sessionsStep);
  if (said === "stall") await recordStall(run, payload.session_id);
  if (said !== "tell") return;
  const rule = sessionsStep ? ` ${NO_HUMAN_RULE}` : "";
  process.stdout.write(JSON.stringify({ decision: "block", reason: `Pairing Buddy run at ${root}.${rule} ${run.action}` }));
}

// A hook that keeps failing blocks at most MAX_FAILED_BLOCKS times in a row per session, so its own bug cannot loop a night.
const MAX_FAILED_BLOCKS = 3;
function failedBlocksLeft(sessionId) {
  try {
    const path = join(tmpdir(), `pairingbuddy-stop-failed-${encodeURIComponent(String(sessionId))}.json`);
    const used = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")).used ?? 0) : 0;
    writeFileSync(path, JSON.stringify({ used: used + 1 }));
    return used < MAX_FAILED_BLOCKS;
  } catch {
    return true;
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
  if (autoPayload !== null && failedBlocksLeft(autoPayload.session_id)) {
    process.stdout.write(JSON.stringify({ decision: "block", reason: `Pairing Buddy's Stop hook failed (${String(e?.message ?? e).slice(0, 200)}), so it could not tell whether work is left. Run pb status --action (node ${PLUGIN}/cli/pb.mjs status --action) and do what it says; end the turn only when it says nothing can go on.` }));
  }
}
