// What a run does next: the status pb prints and the one sentence the hooks tell a turn. It reads and never writes,
// and it is loaded only once run state is found, so a hook outside a run never pays for it. Node built-ins only.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { GO_ON_WAIT, PUBLISH_GATE, answeredGate, blockingGate, gatesFor, isPublishApproved, publishApproval } from "./gates.mjs";
import { LedgerRefused, LedgerShaMismatch, LedgerUnreadable, isPublishRun, isRefreshRun, readLedger, seenRecently } from "./ledger.mjs";
import { coveredTests, fixesOf, spendTotals } from "./stage-run.mjs";
import { graphFor, isStageActive, isStageUnstarted, loadStages, nextAttempt, nextStage, startLeaseSecondsLeft } from "./stages.mjs";
import { humanCommand, pbCommand, shaMismatchRemedy } from "./verbs.mjs";
import { SPIKE_SETUP_FILE } from "./unit-files.mjs";
import { fixesLine, forYou, plainName, stageRun } from "./plain-names.mjs";
import { CONFIG_GATE, CONFIG_WAIT_LINE, TYPED_FALLBACKS } from "./config-wait.mjs";
import { HUMAN_WAIT_FILE, pendingProposals, withHumanWait } from "./human-wait.mjs";
import { FINISH_VERBS, refusedAction, standingRefusal } from "./refused-verb.mjs";
import { CRASH_FILE, crashAction, withCrash } from "./crash.mjs";
import { unitStatusRunning } from "./unit-status-mark.mjs";
import { unitReadyToPublish } from "./next-unit.mjs";
import { baseFirstRoute, baseTakeInMoves, baseTakeInRoute, conflictMendAction, unitEndRoute } from "./unit-end.mjs";
import { parkingAction } from "./park-route.mjs";
import { HARD, PUBLISH_TRIES, STAGE_SILENT_MS, STAGE_TRIES, autoDecide, forcedPark, holdFrom, isSelfFault, isWeighed, pausedOver, publishTriesLeft, routeOf, triesSpentAt } from "./auto-route.mjs";
import { loopHold } from "./auto-loop.mjs";
import { parkedAnswerBlock, parkedEntries } from "./parked.mjs";
import { stageDead, stageGhost, stageLimit } from "./stage-liveness.mjs";
import { readPause } from "./pause.mjs";
import { driftOver } from "./build-drift.mjs";
import { readDriftMarker } from "./session-build.mjs";
import { futileRerun } from "./futile-rerun.mjs";
import { readStageInputs } from "./stage-inputs.mjs";
import { withoutFailing } from "./handoffs.mjs";
import { answeredLine } from "./glance.mjs";
import { handedFailing } from "./existing-tests.mjs";
import { homesOf } from "./plan-store.mjs";

const STAGE_SILENT_MINUTES = Math.round(STAGE_SILENT_MS / 60_000);

// The stop a rerun of the stage answers to: the run's own, else the one pb stage fail cleared from the stage that failed
// last (its record keeps the code), or null.
export function stageStopOf(ledger) {
  if (ledger.stop !== null) return ledger.stop;
  if (ledger.stage?.status !== "failed") return null;
  const entry = (ledger.stages ?? []).findLast((stage) => stage.name === ledger.stage.name);
  return typeof entry?.clearedCode === "string" ? { code: entry.clearedCode, reason: entry.clearedStop ?? entry.clearedCode, ...(entry.clearedInputs === undefined ? {} : { inputs: entry.clearedInputs }) } : null;
}

// Whether a rerun of the stage is futile (shared-node/futile-rerun.mjs): a stop, whatever its code, with nothing that feeds
// the stage changed since its last try started. A stop only the human moves (route HARD) is theirs, never a rerun, and a
// try a usage limit cut short (stageLimit) is no try: the run holds until the reset, then runs it again.
export function futileOf(ledger, root) {
  const answers = stageStopOf(ledger);
  if (answers === null || routeOf({ kind: "stop", code: answers.code }) === HARD || stageLimit(ledger) !== null) return { futile: false };
  return futileRerun({ stopRecord: answers, startedWith: ledger.stage?.inputs, now: readStageInputs(root, ledger.task) });
}

// What the session does with a futile stop: no rerun, the unit set aside with the stop recorded, the human asked.
const futileStep = (why) => `A rerun cannot change it: ${why}. Do not clear the stop or start the stage again. Run ${pbCommand("unit park")}: it sets the unit aside with the stop recorded and nothing pushed, and the human answers it from /pb-questions with what should change (pb takes it up again on its own once pb itself changes). Then run ${pbCommand("status --action")} and go on.`;

// What the session does when a stage's tries are spent (shared-node/auto-route.mjs STAGE_TRIES): no attempt past the cap,
// the unit set aside as a decision with the failure recorded, the human asked with its evidence.
const spentStep = (stage) => `Stage ${stage} failed on each of its ${STAGE_TRIES} tries, pb's cap, so pb starts no further attempt. Do not clear a stop or start the stage again. Run ${pbCommand("unit park")}: it sets the unit aside with the failure recorded and nothing pushed, and the human answers it from /pb-questions with what should change (pb takes it up again on its own once pb itself changes). Then run ${pbCommand("status --action")} and go on.`;

// The failed stage whose next attempt would be past its tries, as { stage, tries } in plain words, or null.
function spentOf(contract, ledger) {
  const step = nextStep(contract, ledger);
  return step !== null && triesSpentAt(ledger, step.stage) ? { stage: plainName(step.stage) ?? step.stage, tries: STAGE_TRIES } : null;
}

function nextStep(contract, ledger) {
  if (isStageActive(ledger)) return null;
  const stage = nextStage(graphFor(contract, ledger.taskType), ledger);
  return stage === undefined ? null : { stage, attempt: nextAttempt(ledger, stage) };
}

// say: the stage's run and its fixes in the plain words a model relays to the human, each its own (sayRun).
export function runStatus(contract, ledger, artifactsDir) {
  const { stage, stop, needsHuman } = ledger;
  const fixes = fixesOf(ledger, artifactsDir);
  return { stage, next: nextStep(contract, ledger), stop, needsHuman, covered: coveredTests(ledger), spend: spendTotals(ledger, artifactsDir, contract), fixes, say: sayRun(stage, fixes) };
}

// "safety-net review: run 6 (restarted 5 times) · fixes: 4 tried, undone: 1 of 5 allowed"; the fixes part only once one was tried.
function sayRun(stage, fixes) {
  if (!stage.name) return "no stage started yet";
  return [`${plainName(stage.name) ?? stage.name}: ${stageRun(stage.attempt)}`, ...(fixes.attempts > 0 ? [fixesLine(fixes)] : [])].join(" · ");
}

// Active with no recorded run and no lease left: the gate marked it, and a declined prompt or a failed start left it.
const isStranded = (ledger) => isStageUnstarted(ledger) && startLeaseSecondsLeft(ledger.stage, Date.now()) === 0;

// A stage that is really running owns the turn. A stop or a stranded stage is still active, and nothing is coming.
// A stage whose workflow went silent past the liveness limit (shared-node/stage-liveness.mjs) is dead, not running.
const isRunning = (ledger, root) => isStageActive(ledger) && ledger.stop === null && !isStranded(ledger) && !stageDead(ledger, root);

// The stages that read the run's task type and failing tests before their first agent: the scenarios stage asks a bug fix
// for its family at once, and covers each failing test.
const TYPED_STAGES = new Set(["code-scenarios"]);

// The full args, because the gate denies a start without them. A run that stored no task has none to give. The task goes
// text with the answers written into it (task-decision.mjs), and a stage that reads the failing tests first gets them apart, as pb works them out now.
function startAction({ stage, attempt }, pluginRoot, ledger, root) {
  const start = (args) => `Start the workflow pairingbuddy:${stage} by name with the args ${JSON.stringify(args)}.`;
  const failing = TYPED_STAGES.has(stage) ? handedFailing(root, ledger) : [];
  const homes = homesOf(root); // a linked worktree with no config of its own: the main checkout's files, for the agents
  const typed = { ...(Object.keys(homes).length === 0 ? {} : { homes }), ...(TYPED_STAGES.has(stage) && typeof ledger.taskType === "string" && ledger.taskType !== "" ? { taskType: ledger.taskType } : {}), ...(failing.length === 0 ? {} : { failing }) };
  if (ledger.task === "") return `${start({ attempt, pluginRoot, ...typed })} This run stored no task, so add the human's task as args.task, an object with a description.`;
  return start({ attempt, pluginRoot, task: { description: withoutFailing(ledger.task) }, ...typed });
}

function activeAction(ledger, root, pluginRoot) {
  const { name, attempt } = ledger.stage;
  const clears = `${pbCommand("stage fail")} clears the stage.`;
  if (isStranded(ledger)) return `Stage ${name} has no recorded run and its start lease is over, so its workflow never started. ${startAction({ stage: name, attempt }, pluginRoot, ledger, root)} If it cannot start, ${clears}`;
  if (isStageUnstarted(ledger)) return `Stage ${name} is active on ${stageRun(attempt)} with no recorded workflow yet. If its Workflow call was declined or failed before it ran, run ${pbCommand("stage release")} to free the start now. Then: ${startAction({ stage: name, attempt }, pluginRoot, ledger, root)} Otherwise wait for its workflow.`;
  if (stageGhost(ledger, root)) return `Stage ${name} is active on ${stageRun(attempt)}, but its workflow ran in a Claude Code process that has ended since (the session started again), so it ended without finishing or stopping. Run ${pbCommand("stage fail")} to clear it and run the stage again, then run ${pbCommand("status --action")}.`;
  if (stageDead(ledger, root)) return `Stage ${name} is active on ${stageRun(attempt)}, but its workflow has written nothing for over ${STAGE_SILENT_MINUTES} minutes, so it ended without finishing or stopping. Run ${pbCommand("stage fail")} to clear it and run the stage again, then run ${pbCommand("status --action")}.`;
  return `Stage ${name} is active on ${stageRun(attempt)}. Wait for its workflow. If that workflow was killed or refused to start, ${clears}`;
}

// The plain name the human knows a gate by, as the progress pane shows it.
const plainGate = (gate) => plainName(gate) ?? `the human's OK at ${gate}`;

// The question box first, since the tap records its answer; the ! command only when an asked question left the gate waiting.
function askHuman(root, gate, question, command = humanCommand(root, `approve ${gate}`)) {
  const fallback = `tell the human the run still needs ${plainGate(gate)} and show them ${command}, then go no further: only they run it.`;
  if (question === undefined) return `Ask the human for it: ${fallback}`;
  const asked = JSON.stringify({ questions: [question] });
  return `If you have not asked them yet, ask with AskUserQuestion, passing exactly this question: ${asked}. Then run ${pbCommand("status --action")}. If you asked and it still waits, ${fallback}`;
}

const sentence = (text) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

// A stop that recorded what happened says so, and what the human can do, before what clears it: a bare code is a black box.
function stopCause(stop) {
  if (typeof stop.detail !== "string") return sentence(stop.reason);
  const options = Array.isArray(stop.options) && stop.options.length > 0 ? ` What the human can do: ${stop.options.map((option, i) => `${i + 1}. ${sentence(option)}`).join(" ")} Tell them both in plain words.` : "";
  return `${plainName(stop.code) ?? stop.code}. What happened: ${sentence(stop.detail)}${options}`;
}

// The order is what the gate enforces: a stop, then a gate, and only then a stage. A stop comes before an active
// stage because every stop the run raises leaves its stage active.
export function nextAction(contract, ledger, root, pluginRoot) {
  const gates = gatesFor(contract, ledger.taskType);
  // A keep-local answer to G:publish is final, not a gate waiting for an approval: pb publish finishes closing the unit.
  const finishVerb = isPublishRun(ledger) ? "publish" : isRefreshRun(ledger) ? "pr refresh" : null;
  if (ledger.stop === null && finishVerb !== null && publishApproval(ledger) === "keep-local") return `The human answered keep local at ${PUBLISH_GATE}, so ${isPublishRun(ledger) ? "the unit is kept local" : "the PR is left unchanged"}. Run ${pbCommand(finishVerb)} to finish closing it.`;
  // The question whether to go on past the human's own stop comes before the stop: it is the way past it.
  if (ledger.needsHuman?.wait === GO_ON_WAIT) return `The human stopped the run at ${plainGate(ledger.needsHuman.gate)}. ${askHuman(root, ledger.needsHuman.gate, ledger.needsHuman.question)}`;
  const answered = answeredGate(gates, ledger);
  if (answered?.answer === "stop") return `The human answered stop at ${plainGate(answered.name)}, so the run stays stopped. Report ${pbCommand("status")} to them and go no further. Only if they say they want to go on, run ${pbCommand("gate eval")}: it gives the question that asks them, and only their answer lifts the stop.`;
  if (answered !== undefined) return `The human answered ${answered.answer} at ${plainGate(answered.name)}. Only they can go on: ask them to type ${humanCommand(root, `approve ${answered.name}`)}`;
  if (ledger.stop !== null) {
    const futile = futileOf(ledger, root);
    if (futile.futile) return `The run has stopped: ${stopCause(ledger.stop)} ${futileStep(futile.why)}`;
  }
  if (ledger.stop !== null) return `The run has stopped: ${stopCause(ledger.stop)} Nothing skips a stop, so report ${pbCommand("status")} to the human and go no further. Do not try to fix pb or start an agent to fix it: a stop pb names is for the human, so report it and wait. Only if they say to go on, ${pbCommand("stage fail")} clears it.`;
  if (isStageActive(ledger)) return activeAction(ledger, root, pluginRoot);
  if (isPublishRun(ledger) && (ledger.needsHuman === null || !waitsOnHuman(ledger, root))) {
    const takeIn = baseTakeInRoute(root);
    if (takeIn !== null) return takeIn;
  }
  if (ledger.needsHuman?.gate === CONFIG_GATE) return `The run is waiting on the human: ${CONFIG_WAIT_LINE}. ${askHuman(root, CONFIG_GATE, ledger.needsHuman.question, humanCommand(root, TYPED_FALLBACKS[CONFIG_GATE]))}`;
  if (ledger.needsHuman !== null) {
    const { gate, reason } = ledger.needsHuman;
    return `The run is waiting for ${plainGate(gate)}: ${reason}. ${askHuman(root, gate, ledger.needsHuman.question, humanCommand(root, TYPED_FALLBACKS[gate] ?? `approve ${gate}`))}`;
  }
  // A publish run nothing runs in waits on the unit: a base to bring in, an answer, a task, a red suite, a stale approval.
  if (isPublishRun(ledger)) {
    const route = unitEndRoute(root, ledger);
    if (route !== null) return route;
  }
  // Base first: a moved base comes in before the task's first commit, so no stage builds on old code.
  if (finishVerb === null) {
    const takeIn = baseFirstRoute(root, ledger);
    if (takeIn !== null) return takeIn;
  }
  const gate = blockingGate(gates, ledger);
  if (gate !== undefined) return `Gate ${gate.name} is due. Run ${pbCommand("gate eval")}.`;
  const step = nextStep(contract, ledger);
  if (ledger.taskType === "spike" && !existsSync(join(root, ".pairingbuddy", "run", "task", SPIKE_SETUP_FILE))) return `The task is a spike and its setup is not recorded yet. Run the setting-up-spike skill in this conversation, then run ${pbCommand("spike setup")}, then run ${pbCommand("status --action")} again.`;
  if (step !== null && step.stage === ledger.stage.name && ledger.stage.status === "failed") {
    // The stop was cleared (pb stage fail), and the attempt it would start meets the same refusal on the same inputs.
    const futile = futileOf(ledger, root);
    if (futile.futile) return `Stage ${step.stage} stopped and its stop was cleared, so ${stageRun(step.attempt)} would come next. ${futileStep(futile.why)}`;
  }
  if (step !== null && triesSpentAt(ledger, step.stage)) return spentStep(step.stage);
  if (step !== null) return startAction(step, pluginRoot, ledger, root);
  if (finishVerb !== null) {
    if (!isPublishApproved(ledger)) return `Gate ${PUBLISH_GATE} is due. Run ${pbCommand("gate eval")}.`;
    const publishFailures = ledger.retries?.publish?.used ?? 0;
    if (finishVerb === "publish" && publishTriesLeft(publishFailures) === 0) return `${pbCommand("publish")} failed ${publishFailures} times, its cap of ${PUBLISH_TRIES} tries, so it is tried no more. Run ${pbCommand("publish")}: it tries nothing, stops the run and so sets the unit aside for the human. Then run ${pbCommand("status --action")}.`;
    if (finishVerb === "publish" && publishFailures > 0) return `The last ${pbCommand("publish")} failed. Run ${pbCommand("publish")} once more as the retry.`;
    return `Every stage and gate is done and ${PUBLISH_GATE} is approved. Run ${pbCommand(finishVerb)}.`;
  }
  return `Every stage and gate is done. Run ${pbCommand("task end")}.`;
}

const isUnreadableLedger = (e) => e instanceof LedgerShaMismatch || e instanceof LedgerRefused || e instanceof LedgerUnreadable || e instanceof SyntaxError;

function unreadable(root, e) {
  return e instanceof LedgerShaMismatch ? shaMismatchRemedy(e.message, root) : `The run at ${root} cannot be read: ${e.message}. Report this to the human and go no further.`;
}

// With no task open, a unit that holds a finished task, and that its plan says is done, still has its publish run to open.
function unpublishedAction(root) {
  try {
    const unit = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "unit.json"), "utf8"));
    // A unit whose plan still has a task in it (a [HUMAN] one included) is not ready to publish, nor one conflicts hold.
    const conflicts = conflictMendAction(root, unit);
    if (conflicts !== null) return conflicts;
    return unit.tasks.length > 0 && unitReadyToPublish(root, unit) ? `No run is open, but the unit's finished task is not published yet: open the publish run with ${pbCommand("run open --kind publish")}` : null;
  } catch {
    return null;
  }
}

// The run as its views and its session read it: a pb crash stands as its stop (crash.mjs).
export function seenRun(ledger, taskDir) {
  const crash = readJsonOr(join(taskDir, CRASH_FILE), undefined);
  return withCrash(ledger, crash);
}

export function actionFor(contract, ledger, root, pluginRoot) {
  if (ledger.crashed !== undefined) return crashAction(ledger.stop, pbCommand(ledger.crashed));
  return humanLineAction(ledger, root) ?? parkedAction(root, ledger)?.action ?? withProposals(unlessRefused(nextAction(contract, ledger, root, pluginRoot), root), root);
}

// The parked units' step (shared-node/park-route.mjs): a unit waiting on the human is set aside while other work can go on,
// and a parked one the human answered is taken up at a task boundary. Never throws: a store it cannot read leaves the
// normal next action standing.
function parkedAction(root, ledger, forced = null) {
  try {
    return parkingAction(root, ledger, forced);
  } catch {
    return null;
  }
}

// The finishing verb an action names as the next step ("Run <pb> publish."), or null.
const namedVerb = (action) => FINISH_VERBS.find((verb) => typeof action === "string" && action.includes(`Run ${pbCommand(verb)}`)) ?? null;

// The kept refusal of the verb the action names, while the state it refused on stands (shared-node/refused-verb.mjs).
function repeatedRefusal(action, root) {
  const verb = namedVerb(action);
  return verb === null ? undefined : standingRefusal(root, readJsonOr(join(root, ".pairingbuddy", "run", HUMAN_WAIT_FILE), undefined), verb);
}

// An action that would send the session back to a verb pb just refused on this same state names the refusal instead.
function unlessRefused(action, root) {
  const refusal = repeatedRefusal(action, root);
  return refusal === undefined ? action : refusedAction(refusal);
}

// The next action, with the config changes still waiting on the human named after it: the run goes on with the config as
// it stands, and the session shows the human the lines; G:publish asks for them before anything goes out.
function withProposals(action, root) {
  const waiting = pendingProposals(readJsonOr(join(root, ".pairingbuddy", "run", "config-proposals.json"), {}).proposals);
  if (action == null || waiting.length === 0) return action;
  const each = waiting.map(({ change, apply, refuse }) => `${change} (apply: ${apply}; refuse: ${refuse})`).join("; ");
  return `${action} Meanwhile a config change waits on the human: ${each}. Show them those lines if you have not, and go on with the config as it stands; publishing waits for their answer.`;
}

// status is null when there is nothing to report but the action. action is null for run state with no open task.
// owner is null with no owner, and for a ledger that cannot say who owns it.
// A unit open with no run: the session carries the guidance over and opens the next run. Only a session with no human is
// told, since with a human the session may be rightly waiting on their answer there.
export const UNIT_WITH_NO_RUN = "A unit is open with no run, and no human answers in this session. Do not wait for one: take the guidance step's no-human path (carry the guidance over as it stands and record it), then run pb status --action and go on with what it says, as opening the next task's run. A stop pb names is not a doubt: at a [HUMAN] task, the plan done, or a line only the human types, do not file a question about it; report it and end the turn.";

// humanHolds: only the human moves the run on from here (a stop, a gate or a line waiting on them, a ledger pb cannot
// read), so a session that ends its turn is right to wait. Otherwise the next step is the session's own to take.
// auto: the session has no human (the auto policy, or claude -p). Then every hold takes its automatic route
// (shared-node/auto-route.mjs) and humanHolds is true only when nothing can go on; nothingCanGoOn says so.
// The human's pause (pb human pause) lies over whatever the run would do next: shared-node/auto-route.mjs pausedOver.
// A session on another pb build than the CLI's lies over it the same way (shared-node/build-drift.mjs driftOver).
export const readRun = (pluginRoot, root, options = {}) => driftOver(pausedOver(readRunAsIs(pluginRoot, root, options), readPause(root)), readDriftMarker(root));

function readRunAsIs(pluginRoot, root, { auto = false } = {}) {
  const taskDir = join(root, ".pairingbuddy", "run", "task");
  const ledgerPath = join(taskDir, "ledger.json");
  if (!existsSync(ledgerPath)) {
    const parked = unitStatusRunning(root) ? null : parkedAction(root, null);
    const base = { root, taskDir, running: unitStatusRunning(root), owner: null, lastSeen: null, status: null, action: parked?.action ?? unpublishedAction(root), humanHolds: parked?.holds ?? false };
    return auto ? autoRun(base, null, null, root, pluginRoot) : base;
  }
  try {
    const contract = loadStages(pluginRoot);
    const ledger = seenRun(readLedger(ledgerPath), taskDir);
    if (process.env.PAIRINGBUDDY_TEST_READRUN_THROW === "1") throw new Error("a bug in pb, as the test asked");
    const status = runStatus(contract, ledger, join(taskDir, "artifacts"));
    const action = actionFor(contract, ledger, root, pluginRoot);
    const parked = ledger.crashed === undefined && humanLineAction(ledger, root) === undefined ? parkedAction(root, ledger) : null;
    const holds = parked !== null ? parked.holds : humanHolds(contract, ledger, root) || repeatedRefusal(nextAction(contract, ledger, root, pluginRoot), root) !== undefined;
    const base = { root, taskDir, running: isRunning(ledger, root) || unitStatusRunning(root), owner: ledger.owner.sessionId, lastSeen: ledger.owner.lastSeen, status, action, humanHolds: holds };
    return auto && !base.running ? autoRun(base, contract, ledger, root, pluginRoot) : { ...base, ...(auto ? { nothingCanGoOn: false } : {}) };
  } catch (e) {
    // Only a ledger that does not read (bad JSON, a broken seal, a record pb refuses) holds the run for the human. Any other
    // error is a bug in pb while reading it: under auto the session reads the run again, and the loop guard sets the unit
    // aside if it keeps failing, instead of a night lost to one throw.
    if (auto && !isUnreadableLedger(e)) return { root, taskDir, running: false, owner: null, lastSeen: null, status: null, humanHolds: false, nothingCanGoOn: false, action: `pb failed while reading the run, with a bug in pb (${String(e?.message ?? e).slice(0, 200)}). Run ${pbCommand("status --action")} again and do what it says.` };
    const base = { root, taskDir, running: false, owner: null, lastSeen: null, status: null, action: unreadable(root, e), humanHolds: true };
    return auto ? { ...base, nothingCanGoOn: true } : base;
  }
}

// ---------- under auto ----------

// The hold a run is in when only the human would move it, in the words the queue shows, or null: the facts read here,
// classified by the one failure pattern (shared-node/auto-route.mjs holdFrom).
function holdOf(contract, ledger, root, pluginRoot) {
  const answered = answeredGate(gatesFor(contract, ledger.taskType), ledger);
  return holdFrom({
    crashed: ledger.crashed,
    crashDetail: ledger.stop?.detail,
    silentStage: stageDead(ledger, root) ? (plainName(ledger.stage.name) ?? ledger.stage.name) : null,
    goOnGate: ledger.needsHuman?.wait === GO_ON_WAIT ? plainGate(ledger.needsHuman.gate) : null,
    answered: answered === undefined ? undefined : { answer: answered.answer, gate: plainGate(answered.name) },
    held: ledger.stop === null ? null : { code: ledger.stop.code, text: ledger.stop.why ?? ledger.stop.reason, futile: futileOf(ledger, root).why },
    spent: spentOf(contract, ledger),
    needsHuman: !waitsOnHuman(ledger, root) ? null : { gate: plainGate(ledger.needsHuman.gate), reason: ledger.needsHuman.reason },
    humanLine: humanLineAction(ledger, root) !== undefined,
    refusal: () => repeatedRefusal(nextAction(contract, ledger, root, pluginRoot), root),
  });
}

// The hold a run under auto is in and what its route decides, or null when the normal next action stands.
function autoVerdict(humanHeld, contract, ledger, root, pluginRoot) {
  const loop = loopHold(root);
  const weighed = isWeighed({ hasLedger: ledger !== null, humanHeld, stopped: ledger?.stop != null, crashed: ledger?.crashed !== undefined, silent: ledger !== null && stageDead(ledger, root), spent: ledger !== null && spentOf(contract, ledger) !== null });
  const hold = loop ?? (weighed ? holdOf(contract, ledger, root, pluginRoot) : null);
  if (hold === null) return null;
  const stage = ledger?.stage?.name || "-";
  const clears = ledger?.stopsCleared?.[stage] ?? 0;
  const parked = parkedAction(root, ledger, forcedPark(hold));
  return { hold, clears, parked, decided: autoDecide({ hold, clears, park: parked?.do === "park" ? "park" : null }) };
}

// What pb unit park sets the open unit aside as under auto: forced is { kind: "decision", why } when the route is to park it
// on a hold the parking rule would not see on its own (a crash, a refusal, a loop), else null; selfFault says the hold is
// pb's own failure. Null when the run is in no hold.
export function autoParkInfo(pluginRoot, root) {
  try {
    const taskDir = join(root, ".pairingbuddy", "run", "task");
    const ledgerPath = join(taskDir, "ledger.json");
    const ledger = existsSync(ledgerPath) ? seenRun(readLedger(ledgerPath), taskDir) : null;
    const contract = ledger === null ? null : loadStages(pluginRoot);
    const verdict = autoVerdict(true, contract, ledger, root, pluginRoot);
    if (verdict === null) return null;
    const forced = verdict.decided?.do === "park" ? forcedPark(verdict.hold) : null;
    // key: the failure's kind (its hold, the stage, its stop code), never its words, so the unit's offer again is once per
    // kind (auto-route.mjs failureCause).
    const key = [verdict.hold.kind, ledger?.stage?.name, verdict.hold.code].filter((part) => typeof part === "string" && part !== "").join(":");
    return { forced, selfFault: isSelfFault(verdict.hold), why: verdict.hold.why, key };
  } catch {
    return null;
  }
}

export const autoParkWait = (pluginRoot, root) => autoParkInfo(pluginRoot, root)?.forced ?? null;

// The run under auto: the hold's route in place of a wait on the human, or the one queue when nothing can go on.
function autoRun(base, contract, ledger, root, pluginRoot) {
  const verdict = autoVerdict(base.humanHolds, contract, ledger, root, pluginRoot);
  if (verdict === null) return { ...base, nothingCanGoOn: base.humanHolds === true };
  const { hold, clears, parked, decided } = verdict;
  if (decided.futile === true) return { ...base, humanHolds: false, nothingCanGoOn: false, action: `Under auto the run never waits while it can go on: the run stopped (${hold.code}). ${RECOMMEND_FIRST} ${futileStep(hold.futileWhy)}` };
  const what = hold.kind === "crash" ? `pb ${ledger.crashed} crashed with a bug in pb` : hold.kind === "dead-stage" ? hold.why : `the run stopped (${hold.code})`;
  if (decided.spent === true) {
    const stage = ledger?.stage?.name || "-";
    return { ...base, humanHolds: false, nothingCanGoOn: false, action: `Under auto the run never waits while it can go on: ${hold.kind === "tries-spent" ? "no try is left" : what}. ${RECOMMEND_FIRST} ${spentStep(stage)}` };
  }
  if (decided.do === "retry") {
    return { ...base, humanHolds: false, nothingCanGoOn: false, action: `Under auto the run never waits while it can go on: ${what}. Run ${pbCommand("stage fail")} to clear it, and the stage runs again (${clears + 1} of its ${STAGE_TRIES} runs with no progress spent), then run ${pbCommand("status --action")} and do what it says.` };
  }
  if (decided.do === "park") return { ...base, humanHolds: false, nothingCanGoOn: false, action: `${RECOMMEND_FIRST} ${parked.action}` };
  return { ...base, humanHolds: true, nothingCanGoOn: true, action: waitAction(root, decided.why) };
}

// Under auto a park comes second to a rework the session can name: a stop question that names it as recommended is taken
// once in place of the park (pb question add --recommend), and G:publish asks the human whether to keep it.
const RECOMMEND_FIRST = `If you can name one rework inside this unit that gets past this (no publish, push or plan change outside it), run ${pbCommand("question add --recommend '<that rework>' --text '<why>'")} first, with no single quote inside either, and do what it says: pb takes it once in place of the park. Otherwise:`;

// What the session says when nothing can go on: the open unit's reason and every parked unit waiting, in one queue.
function waitAction(root, why) {
  let waiting = [];
  try {
    waiting = parkedEntries(root).filter((entry) => entry.kind !== "aside");
  } catch {
    waiting = [];
  }
  const others = waiting.length === 0 ? "" : ` Also waiting: ${waiting.map(({ unit, why: parkedWhy }) => `"${unit}"${parkedWhy ? ` (${parkedWhy})` : ""}`).join(", ")}.`;
  let lines = "";
  try {
    lines = parkedAnswerBlock(root, waiting.map(({ id }) => id));
  } catch {
    lines = "";
  }
  return `Nothing can go on without the human: ${why}.${others} Nothing was pushed. Tell the human in plain words to type /pb-questions to answer, then end the turn.${lines}`;
}

// A publish run's wait at G:publish yields to the base take-in (or its conflicts) pb itself does first: no human holds it.
const waitsOnHuman = (ledger, root) => ledger.needsHuman !== null && !(isPublishRun(ledger) && ledger.needsHuman.gate === PUBLISH_GATE && baseTakeInMoves(root));

const humanHolds = (contract, ledger, root) =>
  ledger.stop !== null || waitsOnHuman(ledger, root) || answeredGate(gatesFor(contract, ledger.taskType), ledger) !== undefined || humanLineAction(ledger, root) !== undefined;

function readJsonOr(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

// What stands between the run and its next step while the human has a line to type (a refusal pb handed them): the session waits for it, so the Stop hook tells it once and lets it idle, never "task end"
// again. Undefined while no such wait stands, or while a stop or a gate question already has the human.
function humanLineAction(ledger, root) {
  const run = join(root, ".pairingbuddy", "run");
  const refusal = readJsonOr(join(run, HUMAN_WAIT_FILE), undefined);
  if (Array.isArray(refusal?.lines) && refusal.lines.length === 0) return undefined;
  const wait = withHumanWait(ledger, { refusal })?.needsHuman;
  if (wait === ledger.needsHuman || wait?.gate === undefined) return undefined;
  const lines = wait.options.map((option) => (option.endsWith(".") ? option : `${option}.`)).join(" ");
  return `The run waits on a line only the human types: ${wait.why}. ${lines} You have shown it to them: go no further until they type it, then go on.`;
}

// How the human moves the run here. An owner seen recently makes a plain adopt refuse, so the line is the --force one at
// once, on the condition that the owner's session is closed: one round, not a refusal and a retype.
function adoptAdvice(root, lastSeen) {
  if (seenRecently(lastSeen)) return `If that session is closed, the human types ${humanCommand(root, "adopt --force")} to move the run here; if it is still working, leave the run to it.`;
  return `To move it here the human types ${humanCommand(root, "adopt")}.`;
}

// How long ago a time was, in the words a human reads: "just now", "3 minutes ago", "2 hours ago", "4 days ago".
function ago(time, now) {
  const minutes = Math.floor((now - Date.parse(time)) / 60_000);
  if (Number.isNaN(minutes)) return "at an unknown time";
  const say = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"} ago`;
  if (minutes < 1) return "just now";
  if (minutes < 60) return say(minutes, "minute");
  if (minutes < 48 * 60) return say(Math.floor(minutes / 60), "hour");
  return say(Math.floor(minutes / (24 * 60)), "day");
}

const named = (id) => (plainName(id) ? `${plainName(id)} (${id})` : id);

// What comes next, plainly: the action when --action asked for it, else what the run waits on.
function nextLine({ stage, stop, stopAnswered, needsHuman, next }, action) {
  if (action) return action;
  if (stop && stopAnswered === true) return ANSWERED_NEXT_STEP;
  if (stop) return "nothing runs until you act on the stop";
  if (needsHuman) return "nothing runs until you answer";
  if (stage?.status === "active") return "wait for the stage to finish";
  return next ? `${named(next.stage)}, ${stageRun(next.attempt)}` : "nothing left to run";
}

// A stop the human answered (needs-you.mjs stopStanding) waits on nobody: the next pb status --action clears it.
const ANSWERED_NEXT_STEP = "pb status --action clears the stop and names the next step";

// pb status for a human at a terminal: a few labelled lines in place of the JSON a pipe gets.
export function statusText(status, { owner, lastSeen, now = Date.now(), action } = {}) {
  const { stage, stop, needsHuman } = status;
  const line = (label, text) => `${`${label}:`.padEnd(11)}${text}`;
  const lines = [line("Stage", stage?.name ? `${named(stage.name)}, ${stage.status || "not started"}, ${stageRun(stage.attempt)}` : "none yet")];
  lines.push(line("Owner", owner ? `session ${owner}, last seen ${ago(lastSeen, now)}` : "none"));
  if (stop && status.stopAnswered === true) lines.push(line("Stopped", answeredLine(stop)));
  else if (stop) lines.push(line("Stopped", [plainName(stop.code), (stop.why ?? stop.reason) && forYou(stop.why ?? stop.reason)].filter(Boolean).join(": ") || "yes"));
  if (typeof stop?.detail === "string") lines.push(line("Why", stop.detail));
  if (Array.isArray(stop?.options)) stop.options.forEach((option, i) => lines.push(i === 0 ? line("You can", `1. ${option}`) : `${" ".repeat(11)}${i + 1}. ${option}`));
  if (needsHuman?.gate) lines.push(line("Needs you", named(needsHuman.gate)));
  if (typeof status.stall?.what === "string") lines.push(line("Stalled", status.stall.what));
  if (status.questions?.open > 0) lines.push(line("Questions", `${status.questions.open} for you${status.questions.likelySettled > 0 ? `, ${status.questions.likelySettled} probably settled` : ""} · type /pb-questions`));
  lines.push(line("Next", nextLine(status, action)));
  return lines.join("\n");
}

// What SessionStart and the compact hook inject.
export function runReport({ root, owner, lastSeen, status, action }, sessionId) {
  const lines = [`A Pairing Buddy run is open at ${root}.`];
  if (owner && sessionId && owner !== sessionId) lines.push(`The run belongs to session ${owner}, last seen ${lastSeen}; this session must not drive it. ${adoptAdvice(root, lastSeen)}`);
  if (status !== null) lines.push(`pb status: ${JSON.stringify(status)}`);
  lines.push(`Next action: ${action ?? "No task is open."}`);
  return lines.join("\n");
}
