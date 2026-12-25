#!/usr/bin/env node
// Stop hook: with a run open and no stage really running, tells the model the next action, so a turn cannot end with
// nobody told. A stop or a stage that never started leaves the stage active with nothing coming, so both are told. The
// block form is the one probe P5 recorded reaching the model. It also continues the turn, so a block must never repeat:
// one next action is told once per session, however many turns pass, and only a changed action blocks again. Each
// session keeps its own notice, so one cannot erase what another was told. An action already told in the chain is not
// told again, so a cycle of actions ends where it comes round (the futile-rerun rule). A session that does not own the run is told nothing,
// unless the run has no owner, and Solo is told nothing, because its own Plan Loop drives the stages.
// stop_hook_active cannot be the guard: it stays true down the chain, so it would leave a second stage untold.
// With no human (the auto policy, or claude -p) the one failure pattern decides (shared-node/auto-route.mjs autoTurnEnd):
// the end is blocked with the next step while work can move, and the loop guard ends a step told again and again.
// A failure stays silent for a session with a human; under auto it blocks with the way back (see the end). Built-ins only outside a run.
// A turn that ends while pb's own work runs in the background (background_tasks: a pb stage workflow, a shell running pb's
// CLI) is a wait in every mode: its completion starts the next turn, so the hook tells no next step
// (shared-node/background-wait.mjs). Only the restart notice for a pb update still shows, where the session has a run.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isAutoMode, isClaudeP } from "../shared-node/auto-mode.mjs";

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)));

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
  const told = inChain && Array.isArray(prior?.told) ? prior.told : [];
  if (told.includes(action) || prior?.action === action) return false;
  return writeNotice(path, { action, told: [...told, action] }) || !inChain;
}

// What a session with no human is told with the next step: its own doubt holds nothing up, since nobody would answer.
// A step that is wrong has its way out (shared-node/route-skip.mjs SKIP_RULE): the hook names it with the step.
const noHumanRule = (skipRule) => `No human answers in this session, so a turn that ends here waits for good. If you doubt the next step, set the doubt aside with pb question add --text and the question in single quotes (one with a single quote: write it under .pairingbuddy/run/input/ and pass --text-file <path>), then do the step anyway: pb's gates decide what needs the human. ${skipRule}`;

// Under auto (docs/design/strict-at-the-edges.md, the top rule) the turn never ends while any work can move: every hold
// takes its automatic route (shared-node/auto-route.mjs), and the hook blocks the end with pb's next step every time, fresh
// turn or not. It lets the turn end only when pb shows nothing can go on, or no step is the session's (a stage is running,
// another session owns the run). The loop guard (shared-node/auto-loop.mjs): the same state told STALL_AFTER times is a
// loop, which sets the unit aside; told twice that many times, the end goes through.
// A pb build on disk newer than the session's ends every turn, in any mode, before anything could block: the restart is
// told once per build, and every later stop (a background stage that ended or was killed wakes the session) ends quietly,
// so nothing pushes the session on before the restart (shared-node/pb-updated.mjs pbDriftEnd).
async function endedForDrift(payload) {
  const { pbDriftEnd } = await import("../shared-node/pb-updated.mjs");
  const { pbBuild } = await import("../shared-node/pb-build.mjs");
  const end = pbDriftEnd({ sessionId: payload.session_id, running: pbBuild(PLUGIN) });
  if (end === null) return false;
  if (end.words !== null) process.stdout.write(JSON.stringify({ systemMessage: end.words }));
  return true;
}

// Self-hosted, where the hook would tell the next step, a unit base with pb code the running build lacks ends the turn
// instead, with the restart for the human, once per base commit (shared-node/pb-updated.mjs selfHostNotice).
async function endedForNewPb(payload, root) {
  const { selfHostNotice } = await import("../shared-node/pb-updated.mjs");
  const { pbBuild } = await import("../shared-node/pb-build.mjs");
  const words = selfHostNotice({ root, sessionId: payload.session_id, pluginDir: PLUGIN, running: pbBuild(PLUGIN) });
  if (words === null) return false;
  process.stdout.write(JSON.stringify({ systemMessage: words }));
  return true;
}

async function tellUnderAuto(payload, root) {
  const { readAutoRun } = await import("../shared-node/auto-read.mjs");
  const { noteTold } = await import("../shared-node/auto-loop.mjs");
  const { afterLoop, autoTurnEnd, workCanMove } = await import("../shared-node/auto-route.mjs");
  if (process.env.PAIRINGBUDDY_TEST_STOP_HOOK_THROW === "1") throw new Error("the Stop hook failed, as the test asked");
  const read = async () => readAutoRun(PLUGIN, root, payload.session_id);
  let run = await read();
  if (!workCanMove(run, payload.session_id)) return;
  // Before the loop guard counts this stop: a turn ended for a restart tells no step.
  if (await endedForNewPb(payload, root)) return;
  let said = autoTurnEnd({ run, sessionId: payload.session_id, count: noteTold(root, run.action) });
  if (said === "reread") {
    run = await read();
    said = afterLoop(run, payload.session_id);
  }
  if (said !== "block") return;
  const { SKIP_RULE } = await import("../shared-node/route-skip.mjs");
  block(`Pairing Buddy run at ${root}. ${noHumanRule(SKIP_RULE)} Next step: ${run.action}`);
}

// The turn goes on: a session whose end is blocked is not done.
let blocked = false;
function block(reason) {
  blocked = true;
  process.stdout.write(JSON.stringify({ decision: "block", reason }));
}

// The turn ends: this session announces itself to the control session as done and ready for the next task.
async function announceDone(payload) {
  try {
    const { agentInFlight } = await import("../shared-node/background-wait.mjs");
    if (agentInFlight(payload.background_tasks)) return;
    const { announce, writeRecord, readRecords, sessionGoal } = await import("../shared-node/control-session.mjs");
    const { homedir } = await import("node:os");
    const dir = join(homedir(), ".pairingbuddy", "control", "records");
    // A session whose question is still open is waiting for an answer, not done.
    if (readRecords({ dir }).some((r) => r.session_id === String(payload.session_id) && r.state === "asking")) return;
    const record = announce({ session_id: String(payload.session_id), goal: sessionGoal({ cwd: payload.cwd }), state: "done", now: new Date().toISOString(), cwd: payload.cwd });
    writeRecord({ dir, record });
  } catch {
    // announcing is best effort: the session's own pane still asks
  }
}

async function holdsRoutedEntry(payload) {
  try {
    const { readInbox } = await import("../shared-node/control-session.mjs");
    const { homedir } = await import("node:os");
    return readInbox({ inboxDir: join(homedir(), ".pairingbuddy", "control", "inbox"), session_id: String(payload.session_id) }).length > 0;
  } catch {
    return false;
  }
}

// Self-hosted, a routed entry would push the session on with the old pb as a next step would: the lag ends the turn first,
// and the entry stays in the inbox. The lag is told once per base commit, so only that stop holds the entry.
async function endedForNewPbWithRouted(payload) {
  if (isClaudeP() || !(await holdsRoutedEntry(payload))) return false;
  try {
    const root = await sessionRunRoot(payload);
    return root !== null && (await endedForNewPb(payload, root));
  } catch {
    return false;
  }
}

// A task or answer the control session routed to this session continues the turn with its text, and the session announces working.
async function continueWithRoutedTask(payload) {
  // A claude -p session has no human's session to take the entry: it stays in the inbox.
  if (isClaudeP()) return false;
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

// With no run and no unit open there is no run root: with no human, the repo the session published from may still have
// the plan's next unit for it.
async function sessionRunRoot(payload) {
  const cwd = typeof payload.cwd === "string" && isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
  const { findSessionHome, findSessionRoot } = await import("../shared-node/run-root.mjs");
  return findSessionRoot(cwd, payload.session_id) ?? (isAutoMode(payload.permission_mode) ? findSessionHome(cwd, payload.session_id) : null);
}

async function tellNextAction() {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  // pb's own work still running in the background starts the next turn when it ends: the turn ends as a wait, not as done.
  const { pbWorkInFlight } = await import("../shared-node/background-wait.mjs");
  if (pbWorkInFlight(payload.background_tasks).length > 0) {
    // The restart notice for a pb update does not wait for that work.
    if ((await sessionRunRoot(payload)) !== null) await endedForDrift(payload);
    return;
  }
  // Before the inbox is taken, run root or not: on a drifted build a routed entry stays there for the restarted session.
  // With no run and nothing routed there is nothing to hold, so no restart is told.
  const driftMatters = (await holdsRoutedEntry(payload)) || (await sessionRunRoot(payload)) !== null;
  if ((driftMatters && (await endedForDrift(payload))) || (await endedForNewPbWithRouted(payload))) {
    // A session still holding a routed entry has work waiting: it is not done.
    if (!(await holdsRoutedEntry(payload))) endingPayload = payload;
    return;
  }
  if (await continueWithRoutedTask(payload)) return;
  endingPayload = payload;
  const root = await sessionRunRoot(payload);
  if (root === null) return;
  if (isAutoMode(payload.permission_mode)) {
    autoPayload = payload;
    return tellUnderAuto(payload, root);
  }
  const { readRun } = await import("../shared-node/next-action.mjs");
  const { forSession } = await import("../shared-node/auto-route.mjs");
  const run = readRun(PLUGIN, root);
  if (!forSession(run, payload.session_id)) return;
  if (await endedForNewPb(payload, root)) return;
  if (!decide(run, payload.session_id, payload.stop_hook_active === true)) return;
  block(`Pairing Buddy run at ${root}. ${run.action}`);
}

// A hook that keeps failing blocks until its blocks stall (shared-node/limits.mjs, each one a try with no progress), so its own
// bug cannot loop a night. A count that cannot be kept blocks no more: an unbounded block is the loop the cap prevents.
async function failedBlocksLeft(sessionId) {
  try {
    const { stalled } = await import("../shared-node/limits.mjs");
    const path = join(tmpdir(), `pairingbuddy-stop-failed-${encodeURIComponent(String(sessionId))}.json`);
    const used = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")).used ?? 0) : 0;
    writeFileSync(path, JSON.stringify({ used: used + 1 }));
    return !stalled(used);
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
// Set once the turn may end: it is announced as done only after nothing has blocked it.
let endingPayload = null;
try {
  if (process.env.PAIRINGBUDDY_SOLO !== "true") await tellNextAction();
  if (autoPayload !== null) clearFailedBlocks(autoPayload.session_id);
} catch (e) {
  if (autoPayload !== null && (await failedBlocksLeft(autoPayload.session_id))) {
    block(`Pairing Buddy's Stop hook failed (${String(e?.message ?? e).slice(0, 200)}), so it could not tell whether work is left. Run pb status --action (node ${PLUGIN}/cli/pb.mjs status --action) and do what it says; end the turn only when it says nothing can go on.`);
  }
}
if (endingPayload !== null && !blocked) await announceDone(endingPayload);
