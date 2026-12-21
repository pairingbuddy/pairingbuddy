// The one rule under auto (docs/design/strict-at-the-edges.md, the top rule): the session never ends a turn, waits or asks
// the human while any work can move. Every hold a run can be in has an automatic route here, and the run waits on the human
// only when pb has shown that nothing can go on. Pure, with no imports but the stop codes and limits, so the mod can load it.
//
// Routes:
// - RETRY: pb stage fail clears the stop (or the crash) and the stage runs again; on its last of STAGE_TRIES the unit is
//   set aside instead.
// - PARK: the unit is set aside (pb unit park, nothing pushed) so the next independent unit goes on; with none, the run
//   waits on the human with one queue.
// - HARD: only the human moves the run on: their own stop, a guard that is off, a run pb cannot read, their own changes.
import {
  ATTEMPT_CAP, BLOCKED, CHECK_FAILED, CHECK_RED, COMMIT_FAILED, COMMIT_PLAN_UNUSABLE, GATE_OFF, PB_CHANGED, HUMAN_STOPPED, MISSING_ARTIFACT, NO_SELECTOR_TEMPLATE, PB_CRASH,
  PR_LABEL_MISSING, TESTS_NOT_BUILT,
} from "./stop-codes.mjs";
import { stallAfter, stalledTries } from "./limits.mjs";

export const RETRY = "retry";
export const PARK = "park";
export const HARD = "hard";

// How many times one stage runs when it keeps failing (a stop, a crash, a dead workflow, or pb stage fail on its own): the
// first run and its reruns. Each failed run that made no progress (limits.mjs stallAfter) counts in the ledger's
// stopsCleared, and the fewest failing tests a failed run left is its stageBest; once none is left, pb offers no further
// attempt and pb unit park sets the unit aside as a decision for the human, with its evidence ask (live, 2026-12-17: a
// stop said "rerun 3 of 3", and after pb stage fail pb status offered the stage's attempt 4).
export const STAGE_TRIES = 3;
// The ledger with one more failed run of the stage, which left failing tests failing (null: not known).
export function withStageTry(ledger, name, failing = null) {
  const after = stallAfter({ stalled: ledger.stopsCleared?.[name] ?? 0, best: ledger.stageBest?.[name] }, failing);
  return { ...ledger, stopsCleared: { ...ledger.stopsCleared, [name]: after.stalled }, ...(after.best === null ? {} : { stageBest: { ...ledger.stageBest, [name]: after.best } }) };
}
// failed: the stage's runs that failed and were closed (stopsCleared); standing: one more failed now and is not closed yet.
export const stageTriesLeft = ({ failed = 0, standing = false } = {}) => Math.max(0, STAGE_TRIES - failed - (standing ? 1 : 0));
// Whether the stage's next attempt would be past its tries: it failed last, and its failed runs used every try. A stage the
// human sent back (redo) or another stage is not judged.
export const triesSpentAt = (ledger, stage) => ledger?.stage?.name === stage && ledger.stage.status === "failed" && stageTriesLeft({ failed: ledger.stopsCleared?.[stage] ?? 0 }) === 0;

// How many times pb publish may fail before the run stops: the first try and one retry. Past it pb publish refuses, and the
// stop is set aside for the human.
export const PUBLISH_TRIES = 2;
export const publishTriesLeft = (used = 0) => Math.max(0, PUBLISH_TRIES - used);

// How many Mend tasks pb puts into a unit's plan for a full suite that fails at HEAD, done one after another, before the
// unit is set aside as a decision for the human: each one's commit moves HEAD, so without a cap a suite that stays red
// would get a Mend for ever.
export const SUITE_MENDS = 3;
export const suiteMendMayOpen = (done) => done < SUITE_MENDS;

// How many send-backs in a row with no progress one stage may get from the stage after it (pb stage back): past it the run
// stops. Each send-back keeps what it left open (open: failing tests, gaps or unmet conditions), and the one asked now
// goes while the series makes progress (limits.mjs stalledTries).
export const SEND_BACKS = 1;
const stalledSends = (sent, open) => stalledTries([...sent.map((back) => back.open ?? null), open ?? null]);
export const sendBackMayGo = (sentBack, to, open = null) => stalledSends((sentBack ?? []).filter((back) => back.to === to), open) <= SEND_BACKS;
// Behaviour handed back to the build and still unbuilt (shared-node/edge-behaviour.mjs) goes back to the build within the
// same cap, every send-back to the build counted. Gaps no build was handed yet (fresh: the safety net found them on a
// later attempt) go to the build like the first ones, until the build ran its STAGE_TRIES attempts (live, build unit T8c:
// the second attempt's gaps were never handed over). Past it, they are doubts at publish (edge-behaviour.mjs GAPS_SPENT).
export const edgeSendBackMayGo = ({ sentBack, fresh = false, open = null }) =>
  sendBackMayGo(sentBack, "code-tdd", open) || (fresh && (sentBack ?? []).filter((back) => back.to === "code-tdd").length < STAGE_TRIES - 1);

// Unmet done conditions at the task's end send the run back to the safety net within the same cap, once more for each
// answer of the human to the ask about them. sent: the end's send-backs to the safety net for them.
export const doneSendBackMayGo = ({ sent, asks = 0, open = null }) => stalledSends(sent, open) <= SEND_BACKS + asks;

// How many times the build is asked to mend a red full suite in one attempt before the run stops.
export const MEND_ASKS = 4;
export const mendAskMayGo = (asked) => asked < MEND_ASKS;

// How many times a pb step the permission classifier denied is retried in one session before it is left denied.
export const PERMISSION_RETRIES = 3;
export const permissionRetryMayGo = (used) => used < PERMISSION_RETRIES;

// How many turn ends in a row a failing Stop hook blocks: its own bug cannot loop a night.
export const FAILED_BLOCKS = 3;
export const failedBlockMayGo = (used) => used < FAILED_BLOCKS;

// How many times the Stop hook may tell the same step on the same state before pb takes it for a loop and sets the unit aside.
export const LOOP_LIMIT = 3;

// How many follow-ups (a rework opened from a review of a rework) a unit has in a row. A task opened from a review is the
// first of a row; past REWORKS_IN_ROW none opens on its own: the last one's findings are open notes, and the unit waits for
// the human at G:publish (a gate, so set aside). The rule that counts the row is shared-node/rework-cap.mjs.
export const FOLLOW_UPS = 1;
export const REWORKS_IN_ROW = 1 + FOLLOW_UPS;
// place: where in the row a task born of a review stands (1 for the first).
export const reworkMayOpen = (place) => place <= REWORKS_IN_ROW;
export const reworkIsLast = (place) => place >= REWORKS_IN_ROW;

// Every stop code pb writes (shared-node/stop-codes.mjs STOP_CODES), once.
export const STOP_ROUTES = {
  [PB_CRASH]: RETRY,
  [MISSING_ARTIFACT]: RETRY,
  [CHECK_FAILED]: RETRY,
  [COMMIT_PLAN_UNUSABLE]: RETRY,
  [COMMIT_FAILED]: RETRY,
  "agent-budget": RETRY,
  // A cap of attempts reached (pb publish's): another attempt is past it, so the stop is set aside for the human.
  [ATTEMPT_CAP]: PARK,
  "step-failed": RETRY,
  "relay-unread": RETRY,
  // pb cannot run one test with this config, and a rerun changes nothing: a decision on the config.
  [NO_SELECTOR_TEMPLATE]: PARK,
  // A red full suite at a stage's end is run again first: one flaky run must not set a unit aside for the night.
  "tests-red": RETRY,
  [TESTS_NOT_BUILT]: PARK,
  [BLOCKED]: PARK,
  [PR_LABEL_MISSING]: PARK,
  // A check red at a stage's start that pb's own mend did not turn green, or a commit that is not pb's own: rerun on the
  // same tree it fails the same way, so it is set aside with its check, error and commit named.
  [CHECK_RED]: PARK,
  [HUMAN_STOPPED]: HARD,
  [GATE_OFF]: HARD,
  [PB_CHANGED]: HARD,
};

// Every other way a run can hold for the human, besides a stop.
export const HOLD_ROUTES = {
  // A pb verb failed with a bug in pb: cleared like a stop, and the step runs again.
  crash: RETRY,
  // A stage whose workflow ended without finishing or stopping (shared-node/stage-liveness.mjs): cleared like a crash.
  "dead-stage": RETRY,
  // The question whether to go on past the human's own stop, and their stop answer at a gate: their word, kept.
  "human-stopped-question": HARD,
  "answered-stop": HARD,
  // The human answered a gate in a way only their typed line finishes (approve after redo, a changed config).
  "answered-gate": PARK,
  // A gate waiting for the human's answer, the config gate among them.
  gate: PARK,
  // A refusal pb handed the human a line for, and a finishing verb pb refused on this same state.
  "human-line": PARK,
  refused: PARK,
  // The Stop hook told the same step on the same state LOOP_LIMIT times: whatever it is, it does not move.
  loop: PARK,
  // The ledger does not read, or its seal does not match: pb cannot tell what the run is.
  unreadable: HARD,
  // The human's own uncommitted changes: pb never moves them, so it cannot set the unit aside or open another.
  "own-changes": HARD,
  // The human paused the run (pb human pause): the running stage finishes, and nothing new starts until they lift it.
  paused: HARD,
  // The session runs another pb build than the CLI it calls (shared-node/build-drift.mjs): only a restart mends it.
  "pb-changed": HARD,
  // A stage that failed on each of its STAGE_TRIES, its stop already cleared: no attempt past the cap, the unit is set aside.
  "tries-spent": PARK,
};

// How many tasks try to resolve one base merge's conflicts before the unit is set aside.
export const CONFLICT_TASKS = 2;
// The route for conflict markers a run cannot resolve itself: the task that resolves them, never a wait on the human until
// CONFLICT_TASKS tasks tried. pb plan next adds it (and ends a publish run); with no plan, pb unit status ends pb's own
// publish run, and with no run open the session opens a code run for it. Every route ends in a code run opened while the
// conflicts are marked, which conflictRunStep keeps open to mend them.
export const conflictTaskMayOpen = (tried) => tried < CONFLICT_TASKS;
export function conflictRoute({ inPublishRun, hasPlan, tried }) {
  if (!conflictTaskMayOpen(tried)) return { do: PARK };
  if (hasPlan) return { do: "plan-next" };
  return { do: inPublishRun ? "unit-status" : "code-run" };
}
export const HOLD_KINDS = ["stop", ...Object.keys(HOLD_ROUTES)];

// Base first: a stale branch makes every suite of a task run on old code, and the base's conflicts show only at its end.
// run: null with no run open, else { kind, stageActive, stageName, commits } (how many commits the task has of its own).
// Why the open run keeps the unit's branch where it is, or null when pb may take the base in now. A running stage holds
// it; a code run holds it once its task has a commit, as a take-in would rewrite the task's work under it.
// way (takeInWay): a merge rewrites no commit, so a task's commits hold only a rebase.
const isUnitEndRun = (kind) => kind === "publish" || kind === "refresh";
export function baseHold(run, { way = "rebase" } = {}) {
  if (run === null || run === undefined) return null;
  const kept = "so the unit's branch stays where it is. Nothing was touched";
  if (run.stageActive) return `a ${run.kind} run is open and its stage ${run.stageName} is running, ${kept}: the base is taken in between stages`;
  if (isUnitEndRun(run.kind) || run.commits === 0 || way === "merge") return null;
  const commits = run.commits === 1 ? "1 commit" : `${run.commits} commits`;
  return `a ${run.kind} run is open and its task has ${commits} of its own, ${kept}: a take-in now would rewrite the task's work under it, so the base comes in after the task ends, before the next task's first stage`;
}

// How a moved base comes into the unit's branch, the one rule for every take-in pb makes or names: by a merge once the
// branch was pushed (a rebase would rewrite the history its pull request and others already have), holds a base merge (a
// rebase would replay or drop what it brought in), or has any commit of its own (own: commits past its base, recorded or
// not). Its pull request is squash-merged, so a rebase gains it nothing, and a rebase can leave a recorded commit with no
// match (live, 2026-12-16: docs commits auto-merged differently and two parked units were refused). Only a branch with
// nothing of its own is rebased, which just moves it onto the base (live, 2026-12-16: a pushed unit was told to run pb
// unit rebase).
export const takeInWay = ({ pushed, merged, own = 0 }) => (pushed || merged || own > 0 ? "merge" : "rebase");

// Whether pb takes the moved base in before the code run's next stage: no commit of the task's own yet, nothing running,
// a clean tree, and no conflict an earlier merge left marked (they are mended first: conflictRunStep). baseMoved and
// treeClean read git, so they are called only when the run could take the base in.
export function takesBaseFirst({ run, baseMoved, treeClean, marked = [] }) {
  if (run === null || run === undefined || isUnitEndRun(run.kind) || baseHold(run) !== null || run.commits !== 0 || marked.length > 0) return false;
  return baseMoved() && treeClean();
}

// Why no base is taken in while an earlier merge's conflicts are still marked, or null: a merge on top of them would mix
// a second merge into the code the mend has not settled yet.
export const conflictsFirst = (marked) => (marked.length === 0 ? null : `conflicts an earlier base merge left are still marked in ${marked.join(", ")}, so nothing was merged: mend them first (pb status --action names the step)`);

// What a take-in verb does about the base: the one rule pb unit status and pb unit rebase read, so pb's own advice is always
// runnable as it stands (live, 2026-12-16: pb unit status said to run pb unit rebase, which refused because the base comes
// in after the task ends, and each pointed at the other). moved: the base moved, or a stacked dependency merged; run: the
// open run as runForBase reads it (pb unit status passes it after the mend is recorded); way: takeInWay; marked: files an
// earlier merge left marked. Returns:
// - { do: "current" }: nothing to take in.
// - { do: "held", why, next }: the base cannot come in now and needs nobody: pb unit status records what it can and says
//   when it comes in; pb unit rebase, asked for a take-in now, refuses with why.
// - { do: "take-in" }: taken in now.
// - { do: "recipe" }: HEAD is off the unit's branch or the tree is dirty, which only the human puts right.
export function takeInStep({ moved, run, way, marked = [], onBranch, clean }) {
  if (!moved) return { do: "current" };
  const why = conflictsFirst(marked) ?? baseHold(run, { way });
  if (why !== null) return { do: "held", why, next: `The base is not taken in now: ${why}. Nothing waits on it: run pb status --action and go on.` };
  return onBranch && clean ? { do: "take-in" } : { do: "recipe" };
}

// pb human take-base: the human's own take-in, by a merge, which rewrites no recorded commit, so a task's commits do not
// hold it. A running stage, a dirty tree or conflicts still marked do. Why it is held, with what to do, or null.
export function takeBaseHold({ run, dirty, marked = [] }) {
  const again = "then run pb human take-base again";
  if (run?.stageActive) return `a ${run.kind} run's stage ${run.stageName} is running, so nothing was merged: wait until it has finished (pb status shows it), ${again}`;
  if (dirty.length > 0) return `the tree is dirty, so nothing was merged: commit or remove these first, ${again}: ${dirty.join(", ")}`;
  return conflictsFirst(marked);
}

// What the open run does about conflicts a base merge left marked (marked: their files). The one rule for every place that
// hands out a run for them (conflictRoute: pb unit status, pb plan next, a publish run's hand-off, pb human take-base) and
// every place that could end that run (pb run open's base-first step, pb unit status inside a run), so a run pb asks for
// is never one pb then ends (live, 2026-12-16: the Mend run ended at its own open, every time).
// - "end": the take-in that just left them (madeNow) ends a code run with nothing of its own yet, so the task that
//   mends them comes first and this one comes back after it.
// - "mend": any other code run mends them inside itself before its next stage; no stage, and so no suite, runs on them.
// - null: nothing marked, a stage running (it finishes first), or not a code run (a publish run hands off: conflictRoute).
export function conflictRunStep({ run, marked, madeNow = false }) {
  if (marked.length === 0 || run?.kind !== "code" || run.stageActive) return null;
  return madeNow && run.commits === 0 ? "end" : "mend";
}

export const mendsInRun = ({ run, marked }) => conflictRunStep({ run, marked }) === "mend";

// The mend's next step inside a code run, in order: "resolve" while a marker is left, "commit" once its files are resolved
// but not committed (pb unit status commits them, since the run's agents cannot commit), "record" once committed but not
// the run's own commit yet (pb unit status records it), null when no mend is pending. pb unit status does each before it
// looks at the base, and pb status --action names the step until it is done.
export function mendStep({ marked, resolvedUncommitted, unrecorded }) {
  if (marked.length > 0) return "resolve";
  if (resolvedUncommitted.length > 0) return "commit";
  return unrecorded.length > 0 ? "record" : null;
}

// The task's baseline predates a base merge HEAD holds, so its red/green checks would compare against the old suite.
// holds(sha, of): whether sha is under of.
export const baselineBehind = ({ baselineHead, merges, holds }) => typeof baselineHead === "string" && merges.some((sha) => !holds(sha, baselineHead));

export const routeOf = (hold) => (hold.kind === "stop" ? (STOP_ROUTES[hold.code] ?? PARK) : (HOLD_ROUTES[hold.kind] ?? PARK));

// hold: { kind, code?, why? } or null; clears: how many times this stage's stop was cleared already; park: "park" when
// setting the unit aside lets other work go on (the parking rule), else null. The human's own uncommitted changes are no
// reason to wait: setting a unit aside never touches them.
// Returns null (the normal next action stands), { do: "retry" }, { do: "park" } or { do: "wait", why }.
// A futile stop (shared-node/futile-rerun.mjs: any stop with nothing that feeds the stage changed) is never rerun:
// another attempt would refuse the same way, so it is set aside for the human's evidence ask at once ({ do: "park",
// futile: true }), whether or not other work goes on meanwhile.
// A stage's tries (stageTriesLeft) are spent when the hold's own failed run was its last: it is set aside the same way
// ({ do: "park", spent: true }), as is a stage that failed its last try with its stop already cleared (tries-spent).
export function autoDecide({ hold, clears = 0, park = null }) {
  if (hold === null || hold === undefined) return null;
  const route = routeOf(hold);
  if (route === HARD) return { do: "wait", why: hold.why ?? hold.kind };
  if (hold.futile === true) return { do: "park", futile: true };
  if (hold.kind === "tries-spent") return { do: "park", spent: true };
  if (route === RETRY) return stageTriesLeft({ failed: clears, standing: true }) > 0 ? { do: "retry" } : { do: "park", spent: true };
  return park === "park" ? { do: "park" } : { do: "wait", why: hold.why ?? hold.kind };
}

// ---------- the one failure pattern: classify, route, say what the session does ----------
// Every path a run can fail on reads the same steps, here: holdFrom classifies what holds the run from facts its caller
// read (shared-node/next-action.mjs reads them from the ledger and the run folder), isWeighed and the loop guard pick the
// hold, autoDecide routes it, and the hooks end or block a turn on workCanMove. Pure: callers bring the facts.

// facts: crashed (the verb pb crashed in, or undefined) and crashDetail; silentStage (the plain name of a stage whose
// workflow went silent, or null); goOnGate (the gate the human's own stop asks about, or null); answered ({ answer, gate }
// of a gate the human answered, or undefined); held ({ code, text, futile? } of the run's stop, or null; futile: why a rerun
// is futile, shared-node/futile-rerun.mjs); spent ({ stage, tries } of a failed stage with no tries left, triesSpentAt, or
// null); needsHuman ({ gate, reason } or null);
// humanLine (a line only the human types stands); refusal (a function giving the finishing verb pb refused on this same
// state, or undefined; called only when nothing before it holds, since working it out reads the next action).
export function holdFrom(facts) {
  if (facts.crashed !== undefined) return { kind: "crash", why: facts.crashDetail };
  if (facts.silentStage !== null && facts.silentStage !== undefined) return { kind: "dead-stage", why: `the workflow of ${facts.silentStage} ended without finishing or stopping` };
  if (facts.goOnGate !== null && facts.goOnGate !== undefined) return { kind: "human-stopped-question", why: `the human stopped the run at ${facts.goOnGate}` };
  if (facts.answered?.answer === "stop") return { kind: "answered-stop", why: `the human answered stop at ${facts.answered.gate}` };
  if (facts.answered !== undefined) return { kind: "answered-gate", why: `it waits for the human's line at ${facts.answered.gate}` };
  if (facts.held !== null && facts.held !== undefined) return { kind: "stop", code: facts.held.code, why: `its run stopped: ${facts.held.text}`, ...(facts.held.futile ? { futile: true, futileWhy: facts.held.futile } : {}) };
  if (facts.spent !== null && facts.spent !== undefined) return { kind: "tries-spent", why: `${facts.spent.stage} failed on each of its ${facts.spent.tries} tries, so pb starts no further attempt` };
  if (facts.needsHuman !== null && facts.needsHuman !== undefined) return { kind: "gate", why: `it waits for the human at ${facts.needsHuman.gate}: ${facts.needsHuman.reason ?? ""}`.replace(/: $/, "") };
  if (facts.humanLine === true) return { kind: "human-line", why: "pb handed the human a line only they type" };
  const refusal = facts.refusal?.();
  if (refusal !== undefined) return { kind: "refused", why: `pb ${refusal.verb ?? "refused a step"} refused: ${String(refusal.message ?? refusal.reason ?? "").slice(0, 300)}` };
  return null;
}

// A stop or a crash is weighed even when the parking rule would set the unit aside at once: one pb can rerun is rerun
// first, so a single failed step never parks a unit for the night.
export const isWeighed = ({ hasLedger = false, humanHeld = false, stopped = false, crashed = false, silent = false, spent = false }) => hasLedger && (humanHeld || stopped || crashed || silent || spent);

// The holds the parking rule reads from the ledger itself (shared-node/park-route.mjs waitOf).
const SEEN_HOLDS = new Set(["stop", "gate"]);

// What a hold is set aside as when its route parks it: null for a stop or a gate the parking rule sees on its own, else a
// decision it would not see.
export const forcedPark = (hold) => (SEEN_HOLDS.has(hold.kind) ? null : { kind: "decision", why: hold.why });

// The holds that are pb's own failure, not a question for the human: pb tries the unit again on its own later
// (retryLater) before the human is asked. A futile stop is none: tried again on the same inputs it refuses the same way.
export const isSelfFault = (hold) => ["crash", "dead-stage", "loop", "refused", "tries-spent"].includes(hold.kind) || (hold.kind === "stop" && hold.futile !== true && STOP_ROUTES[hold.code] === RETRY);

// How many times pb takes a unit up again on its own after its own failure set it aside, before the human decides.
export const AUTO_RETRIES = 2;

// The causes a parked unit is offered again for, each offered once: pb unit switch records the cause it took the unit up
// for on the unit (entry.offered, kept when it is parked again), and no route offers it again for a cause already
// offered, so status never cycles on a unit that comes back parked the same (live, 2026-12-17: unit 008's Mend had nothing
// to change, and each time pb parked it, status at once offered it again). pb's own failure is a cause by its kind
// (entry.failureKey), never its words, which an agent's text changes on each try.
export const failureCause = (entry) => `failure:${entry?.failureKey ?? entry?.failure ?? "unknown"}`;
export const buildCause = (build) => `build:${build}`;
export const baseCause = (tip) => `base:${tip}`;
export const offeredFor = (entry, cause) => (Array.isArray(entry?.offered) ? entry.offered : []).includes(cause);

// Whether a unit set aside for pb's own failure is taken up again on its own, not yet the human's decision: once per kind
// of failure, and AUTO_RETRIES times in all.
export const retryLater = (entry) => entry.selfFault === true && entry.goOn !== true && (entry.autoRetries ?? 0) < AUTO_RETRIES && !offeredFor(entry, failureCause(entry));

// A parked decision pb may take up on its own when something it ran on changed: pb's own hold or stop, never a gate's
// question or the human's own stop, which are theirs whatever changed.
function ownHold(entry, ledger) {
  if (entry?.kind !== "decision" || entry.goOn === true) return false;
  if (ledger?.needsHuman) return false;
  if (ledger?.stop) return ledger.stop.code !== HUMAN_STOPPED;
  return entry.held === true || entry.selfFault === true;
}

// Whether pb takes a parked unit up again on its own because pb itself changed since the unit stopped or was set aside
// (entry.pbBuild, the build it parked on, against build, the build now): a fix in pb may be what it waited for, so it is
// tried once on the new build before the human is asked; parked again, it records the new build, so it is tried once.
export function retryOnNewBuild(entry, ledger, build) {
  if (typeof entry?.pbBuild !== "string" || typeof build !== "string" || build === entry.pbBuild) return false;
  return ownHold(entry, ledger) && !offeredFor(entry, buildCause(build));
}

// The same for a new base (entry.baseTip, the base tip it parked on, against move.tip, the tip now), only when the base's
// change touches files the unit changed (move.touched): a change elsewhere changes nothing it runs on. Once per unit, not
// once per tip: a busy base moves on every merge, so a tip is no stable fact (live, 2026-12-18: three units came back
// for another round of failing checks on each merge). Taken up once for a moved base, the unit's next ask is the human's.
const offeredBase = (entry) => (Array.isArray(entry?.offered) ? entry.offered : []).some((cause) => typeof cause === "string" && cause.startsWith(baseCause("")));
export function retryOnNewBase(entry, ledger, move) {
  if (typeof entry?.baseTip !== "string" || typeof move?.tip !== "string" || move.tip === entry.baseTip || move.touched !== true) return false;
  return ownHold(entry, ledger) && !offeredBase(entry);
}

// The loop guard's limits (shared-node/auto-loop.mjs keeps the marker). pb status --action is read more often than a turn
// ends, so the same state named by status counts as a loop only past STATUS_LOOP_LIMIT readings in a row. A cycle between
// states never repeats one state in a row: a state seen CYCLE_LIMIT times in the last tellings is a loop too, and so is a
// chain of CHAIN_CAP tellings with HEAD never moving.
export const STATUS_LOOP_LIMIT = 2 * LOOP_LIMIT;
export const CYCLE_LIMIT = 3 * LOOP_LIMIT;
export const CHAIN_CAP = 60;

// Why the marker shows a loop on the state as it is now, or null.
// The same state in a row (count, statusCount) is judged only on the state the marker last noted. A cycle never repeats one
// state in a row, so it is judged on the history whatever state was noted last, and a chain with no commit on the HEAD
// (head: the HEAD now) whatever the state; with no head given, the chain is judged on the marker's own state only.
export function loopWhy(marker, fingerprint, head) {
  if (marker === null || marker === undefined) return null;
  const same = marker.fingerprint === fingerprint;
  if (same && (marker.count ?? 0) >= LOOP_LIMIT) return `pb named the same step ${marker.count} times and the run did not move`;
  if (same && (marker.statusCount ?? 0) >= STATUS_LOOP_LIMIT) return `pb status named the same step ${marker.statusCount} times and the run did not move`;
  const seen = (marker.history ?? []).filter((fp) => fp === fingerprint).length;
  if (seen >= CYCLE_LIMIT) return `the run came back to the same state ${seen} times, going round in a cycle`;
  const onHead = head === undefined ? same : marker.head === head;
  if (onHead && (marker.sinceHead ?? 0) >= CHAIN_CAP) return `pb named ${marker.sinceHead} steps in a row and none of them made a commit`;
  return null;
}

// The loop hold the marker shows on the state as it is now (fingerprint), or null.
export function loopHoldFrom(marker, fingerprint, head) {
  const why = loopWhy(marker, fingerprint, head);
  if (why === null) return null;
  return { kind: "loop", why: `${why} (${String(marker.action ?? "").replace(/\s+/g, " ").slice(0, 400)})` };
}

// Three times the longest a live workflow goes without a write (a runner's 9-minute wait on a job), plus margin.
export const STAGE_SILENT_MS = 30 * 60 * 1000;

// True when the active stage has a recorded workflow whose newest transcript write (newest, in ms, or null when the folder
// does not read) is older than STAGE_SILENT_MS. A stage with no recorded run, no transcript folder, or a stop is not judged.
export function stageSilentAt(ledger, newest, now) {
  const stage = ledger?.stage;
  if (stage?.status !== "active" || ledger.stop !== null || typeof stage.runId !== "string" || stage.runId === "" || typeof stage.transcriptDir !== "string") return false;
  return newest !== null && newest !== undefined && now - newest > STAGE_SILENT_MS;
}

// True when the active stage's workflow belongs to a Claude Code process that is gone: a workflow runs inside the process
// that started it, so a stage started (startedAt) before its session's latest start (sessionStartAt, ISO) died with the
// earlier process. A stage with no recorded run, no start time, a stop, or no known session start is not judged.
export function stageGhostAt(ledger, sessionStartAt) {
  const stage = ledger?.stage;
  if (stage?.status !== "active" || ledger.stop !== null || typeof stage.runId !== "string" || stage.runId === "") return false;
  const [started, restarted] = [Date.parse(stage.startedAt ?? ""), Date.parse(sessionStartAt ?? "")];
  return Number.isFinite(started) && Number.isFinite(restarted) && started < restarted;
}

// The run as the human's pause leaves it (pause: { at } while paused, else null). A stage still running finishes; once
// nothing runs, the run holds on the pause, a hold only the human lifts, and no next step is named.
export function pausedOver(run, pause) {
  if (pause === null || pause === undefined) return run;
  if (run.running === true) return { ...run, paused: true };
  const hold = { kind: "paused", why: "paused by you" };
  const waits = routeOf(hold) === HARD;
  // A usage limit's hold (pause.mjs limitHold) says why and when it ends; pb status --action lifts it at the reset.
  const said = typeof pause.why === "string" ? `The run holds: ${pause.why}. No new stage starts. Nothing was pushed. Tell the human that in plain words, then end the turn.` : `The run is ${hold.why} (pb human pause): no new stage starts. Nothing was pushed. Tell the human in plain words that the run is paused and that it goes on when they say go on or type ! pb human resume, then end the turn.`;
  return { ...run, paused: true, humanHolds: waits, nothingCanGoOn: waits, action: said };
}

// The next step is this session's: no stage runs, an action stands, and no other session owns the run.
export const forSession = (run, sessionId) => run.running !== true && run.action !== null && run.action !== undefined && (run.owner === null || run.owner === undefined || run.owner === sessionId);

// Under auto, work can move: the step is this session's and the human holds nothing. The Stop hook blocks a turn's end and
// the gate denies AskUserQuestion on exactly this.
export const workCanMove = (run, sessionId) => forSession(run, sessionId) && run.humanHolds !== true;

// The Stop hook under auto, told the run and how many times in a row it told this state: "end" lets the turn end, "block"
// tells the next step, "stall" lets it end and keeps the stall, "reread" reads the run again (afterLoop decides then).
export function autoTurnEnd({ run, sessionId, count }) {
  if (!workCanMove(run, sessionId)) return "end";
  if (count > 2 * LOOP_LIMIT) return "stall";
  if (count >= LOOP_LIMIT) return "reread";
  return "block";
}

// At the loop limit the run is read again: the loop's hold may have set the unit aside (block with the new step), or left
// nothing but the human's queue (end, keeping the stall).
export function afterLoop(run, sessionId) {
  if (!forSession(run, sessionId)) return "end";
  return run.humanHolds === true ? "stall" : "block";
}
