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
// Any failure stays silent, because a hook that errors here must not cost a turn. Built-ins only outside a run.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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

// A unit open with no run: readRun has no action there, since a session with a human may be rightly waiting on them. With
// no human, the session is told to go on, once, with the notice kept in run/.
// Where the unit's plan stops (a [HUMAN] task, the plan done), the stop is pb's and the session reports it: nothing is told.
async function withUnitOnly(run, root, payload, action) {
  const runDir = join(root, ".pairingbuddy", "run");
  if (run.action !== null || !existsSync(join(runDir, "unit.json")) || !noHumanAnswers(payload)) return run;
  const { unitPlanStops } = await import("../shared-node/next-unit.mjs");
  if (unitPlanStops(root, JSON.parse(readFileSync(join(runDir, "unit.json"), "utf8")))) return run;
  return { ...run, taskDir: runDir, action };
}

// After a publish no run and no unit are open: with no human, the session that published is told to open the plan's next
// unit, with the notice kept in run/. A session with a human may be ending there on purpose, so it is told nothing.
async function withNextUnit(run, root, payload) {
  if (run.action !== null || !noHumanAnswers(payload)) return run;
  const { nextUnitAction } = await import("../shared-node/next-unit.mjs");
  const action = nextUnitAction(root, payload.session_id);
  return action === null ? run : { ...run, taskDir: join(root, ".pairingbuddy", "run"), action };
}

// Under auto (docs/design/strict-at-the-edges.md, the top rule) the turn never ends while any work can move: every hold
// takes its automatic route (shared-node/auto-route.mjs), and the hook blocks the end with pb's next step every time, fresh
// turn or not. It lets the turn end only when pb shows nothing can go on, or no step is the session's (a stage is running,
// another session owns the run). The loop guard (shared-node/auto-loop.mjs): the same state told LOOP_LIMIT times is a
// loop, which sets the unit aside; told twice that many times, the end goes through and the run records the stall.
async function tellUnderAuto(payload, root) {
  const { readRun, UNIT_WITH_NO_RUN } = await import("../shared-node/next-action.mjs");
  const { noteTold } = await import("../shared-node/auto-loop.mjs");
  const { LOOP_LIMIT } = await import("../shared-node/auto-route.mjs");
  const read = async () => withNextUnit(await withUnitOnly(readRun(PLUGIN, root, { auto: true }), root, payload, UNIT_WITH_NO_RUN), root, payload);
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
  if (noHumanAnswers(payload)) return tellUnderAuto(payload, root);
  const { readRun, UNIT_WITH_NO_RUN } = await import("../shared-node/next-action.mjs");
  const run = await withNextUnit(await withUnitOnly(readRun(PLUGIN, root), root, payload, UNIT_WITH_NO_RUN), root, payload);
  // With no human, and nothing that only the human moves on, the next step is the session's to take whatever it doubts.
  const sessionsStep = noHumanAnswers(payload) && run.humanHolds !== true;
  if (!isForSession(run, payload.session_id)) return;
  const said = decide(run, payload.session_id, payload.stop_hook_active === true, sessionsStep);
  if (said === "stall") await recordStall(run, payload.session_id);
  if (said !== "tell") return;
  const rule = sessionsStep ? ` ${NO_HUMAN_RULE}` : "";
  process.stdout.write(JSON.stringify({ decision: "block", reason: `Pairing Buddy run at ${root}.${rule} ${run.action}` }));
}

try {
  if (process.env.PAIRINGBUDDY_SOLO !== "true") await tellNextAction();
} catch {
  // Silent by design: see the header.
}
