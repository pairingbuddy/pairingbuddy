// The one rule under auto (docs/design/strict-at-the-edges.md, the top rule): the session never ends a turn, waits or asks
// the human while any work can move. Every hold a run can be in has an automatic route here, and the run waits on the human
// only when pb has shown that nothing can go on. Pure, with no imports but the stop codes and limits, so the mod can load it.
//
// Routes:
// - RETRY: pb stage fail clears the stop (or the crash) and the stage runs again; on its last of STALL_AFTER the unit is
//   set aside instead.
// - PARK: the unit is set aside (pb unit park, nothing pushed) so the next independent unit goes on; with none, the run
//   waits on the human with one queue.
// - DECIDE: pb decides it and records the decision (pb gate eval), and the run goes on.
// - HARD: only the human moves the run on: their own stop or pause, a guard that is off, a run pb cannot read.
import {
  ATTEMPT_CAP, BLOCKED, CHECK_FAILED, COMMIT_FAILED, GATE_OFF, PB_CHANGED, HUMAN_STOPPED, MISSING_ARTIFACT, CONFIG_CANNOT_RUN, PB_CRASH,
  TESTS_NOT_BUILT,
} from "./stop-codes.mjs";
import { STALL_AFTER, stallAfter, stalled, stalledTries, withTry } from "./limits.mjs";

export { STALL_AFTER };
export const RETRY = "retry";
export const PARK = "park";
export const DECIDE = "decide";
export const HARD = "hard";

// A stage that keeps failing (a stop, a crash, a dead workflow, or pb stage fail on its own) runs again while its failed
// runs make progress (limits.mjs, the one stall rule): each failed run that made none counts in the ledger's stopsCleared,
// and the fewest failing tests a failed run left is its stageBest. Once stalled, pb offers no further attempt and pb unit
// park sets the unit aside as a decision for the human, with its evidence ask.
// The ledger with one more failed run of the stage, which left failing tests failing (null: not known).
export function withStageTry(ledger, name, failing = null) {
  const after = stallAfter({ stalled: ledger.stopsCleared?.[name] ?? 0, best: ledger.stageBest?.[name] }, failing);
  return { ...ledger, stopsCleared: { ...ledger.stopsCleared, [name]: after.stalled }, ...(after.best === null ? {} : { stageBest: { ...ledger.stageBest, [name]: after.best } }) };
}
// failed: the stage's runs that failed with no progress and were closed (stopsCleared); standing: one more failed now.
export const stageTriesLeft = ({ failed = 0, standing = false } = {}) => Math.max(0, STALL_AFTER - failed - (standing ? 1 : 0));
// The step an accepted answer's item is kept under (edge-behaviour.mjs, task-decision.mjs withDecisionGap).
export const ACCEPTED_STEP = "decision";
// What a piece of work changes, its one declaration (Progress rule 1): a finding's or a question's `changes`, an item's
// `kind`; a question whose findings were all declared structure (structureFindings) changes structure. An older
// question's `defect: true` is behaviour.
export const BEHAVIOUR = "behaviour";
export const STRUCTURE = "structure";
export const changesOf = (work) => [work?.changes, work?.kind, work?.defect === true && BEHAVIOUR, work?.findings?.length > 0 && work.findings.every((gist) => work.structureFindings?.includes(gist)) && STRUCTURE].find((said) => said === BEHAVIOUR || said === STRUCTURE) ?? null;
// What a piece of work changes decides who does it, the one router wherever pb sends work: behaviour (a defect fix, or
// behaviour the code lacks) is the build's, test first; structure the refactor route's; an accepted answer declaring
// neither is a repair, the safety net's fixer's, which does it or declares what it is; anything else undeclared (a step's
// new_behaviour, a finding) is behaviour. A doubt about meaning or scope is no work: the human's, or pb's default.
export const workRoute = (work) => (changesOf(work) === STRUCTURE ? "refactor" : changesOf(work) !== BEHAVIOUR && work?.from?.step === ACCEPTED_STEP ? "fixer" : "build");
// The accepted items no step was handed yet: work pb took into the run that nothing has tried (Progress rule 5). Only the
// fixer's buy its stage a run; the build's go to the build.
export const acceptedNotHanded = (ledger) => (Array.isArray(ledger?.tests?.edgeGaps) ? ledger.tests.edgeGaps : []).filter((gap) => workRoute(gap) === "fixer" && gap.tried === undefined && gap.handed === undefined && gap.doubt === undefined);
// Whether a stage may run again, the one reading of it (the gate, pb status, the hold's route, the park, question add):
// while its tries are not spent, or while accepted work no step was handed yet waits, which the run does first. Each item
// buys the run that hands it, once: a repeat of it is no new item (edge-behaviour.mjs withEdgeGaps), so it buys none.
// failed: the stage's runs that failed with no progress and were closed; standing: one more failed now; accepted: the
// count of acceptedNotHanded.
export const stageRuns = ({ failed = 0, standing = false, accepted = 0 } = {}) => stageTriesLeft({ failed, standing }) > 0 || accepted > 0;
// Whether the stage's next attempt would be past its tries: it failed last, and it may not run again (stageRuns). A stage
// the human sent back (redo) or another stage is not judged.
export const triesSpentAt = (ledger, stage) => ledger?.stage?.name === stage && ledger.stage.status === "failed" && !stageRuns({ failed: ledger.stopsCleared?.[stage] ?? 0, accepted: acceptedNotHanded(ledger).length });

// A send-back goes while the task's send-backs make progress: every one is a try of one series, whatever sent it (a stage,
// the task end's checks) and wherever it went. Each keeps what it left open (open: failing tests, gaps or unmet
// conditions; none known is no progress), and the one asked now is the series' next try.
export const sendBackMayGo = (sentBack, open = null) => !stalled(withTry((sentBack ?? []).map((back) => back.open ?? null), open));

// What pb does first with each stop code pb writes (shared-node/stop-codes.mjs STOP_CODES), once. Whose call the stop is,
// the human's or pb unable to go on, is another question, stop-codes.mjs DECISION_STOPS: tests-red is the human's call, and
// still runs again first, since one flaky run must not set a unit aside.
export const STOP_ROUTES = {
  [PB_CRASH]: RETRY,
  [MISSING_ARTIFACT]: RETRY,
  [CHECK_FAILED]: RETRY,
  [COMMIT_FAILED]: RETRY,
  // A cap of attempts reached (pb publish's): another attempt is past it, so the stop is set aside for the human.
  [ATTEMPT_CAP]: PARK,
  "step-failed": RETRY,
  // The test config cannot run the task's tests, and a rerun changes nothing: a decision on the config.
  [CONFIG_CANNOT_RUN]: PARK,
  // A red full suite at a stage's end is run again first: one flaky run must not set a unit aside for the night.
  "tests-red": RETRY,
  [TESTS_NOT_BUILT]: PARK,
  [BLOCKED]: PARK,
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
  // The human answered a gate with words of their own: pb takes them as their guidance, passes the gate and records it.
  "answered-gate": DECIDE,
  // A gate waiting for the human's answer, the config gate among them.
  gate: PARK,
  // A refusal pb handed the human a line for, and a finishing verb pb refused on this same state.
  "human-line": PARK,
  refused: PARK,
  // The Stop hook told the same step on the same state STALL_AFTER times: whatever it is, it does not move.
  loop: PARK,
  // The ledger does not read, or its seal does not match: pb cannot tell what the run is.
  unreadable: HARD,
  // The human paused the run (pb human pause): the running stage finishes, and nothing new starts until they lift it.
  paused: HARD,
  // The session runs another pb build than the CLI it calls (shared-node/build-drift.mjs): only a restart mends it.
  "pb-changed": HARD,
  // A stage that failed on each of its STALL_AFTER, its stop already cleared: no attempt past the cap, the unit is set aside.
  "tries-spent": PARK,
};

// The route for conflict markers a run cannot resolve itself: the task that resolves them, never a wait on the human until
// the tasks that tried them stalled (limits.mjs; tried: the tasks that tried, each one that left markers made no progress,
// or their series). pb plan next adds it (and ends a publish run); with no plan, pb unit status ends pb's own publish run,
// and with no run open the session opens a code run for it. Every route ends in a code run opened while the conflicts are
// marked, which conflictRunStep keeps open to mend them.
export const conflictTaskMayOpen = (tried) => !stalled(tried);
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
// unit rebase). A base that no longer holds where the unit left it (replaced: its unit built again on a new branch) is
// rebased from there even with commits of the unit's own, since a merge would keep the old base's work the new one dropped.
export const takeInWay = ({ pushed, merged, own = 0, replaced = false }) => (pushed || merged || (own > 0 && !replaced) ? "merge" : "rebase");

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

// Whose dirty file, the one rule (shared-node/leftovers.mjs): every dirty file pb's own test runs did not write is the
// human's, never touched and never a reason to refuse, except a branch change (a merge or a rebase of the unit) that would
// run over it. The hold for that, or null: done names what was not done ("merged"), again how to go on.
export const dirtyHold = (dirty, done, again) => (dirty.length === 0 ? null : `the tree is dirty, so nothing was ${done}: commit or remove these first, ${again}: ${dirty.join(", ")}`);

// pb human take-base: the human's own take-in, by a merge, which rewrites no recorded commit, so a task's commits do not
// hold it. A running stage, a dirty tree or conflicts still marked do. Why it is held, with what to do, or null.
export function takeBaseHold({ run, dirty, marked = [] }) {
  const again = "then take the base in again";
  if (run?.stageActive) return `a ${run.kind} run's stage ${run.stageName} is running, so nothing was merged: wait until it has finished (pb status shows it), ${again}`;
  return dirtyHold(dirty, "merged", again) ?? conflictsFirst(marked);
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
// Returns null (the normal next action stands), { do: "retry" }, { do: "decide" }, { do: "park" } or { do: "wait", why }.
// A futile stop (shared-node/futile-rerun.mjs: any stop with nothing that feeds the stage changed) is never rerun:
// another attempt would refuse the same way, so it is set aside for the human's evidence ask at once ({ do: "park",
// futile: true }), whether or not other work goes on meanwhile.
// A stage's tries (stageTriesLeft) are spent when the hold's own failed run was its last: it is set aside the same way
// ({ do: "park", spent: true }), as is a stage that failed its last try with its stop already cleared (tries-spent).
export function autoDecide({ hold, clears = 0, accepted = 0, park = null }) {
  if (hold === null || hold === undefined) return null;
  const route = routeOf(hold);
  if (route === HARD) return { do: "wait", why: hold.why ?? hold.kind };
  if (route === DECIDE) return { do: "decide" };
  if (hold.futile === true) return { do: "park", futile: true };
  if (hold.kind === "tries-spent") return { do: "park", spent: true };
  if (route === RETRY) return stageRuns({ failed: clears, standing: true, accepted }) ? { do: "retry" } : { do: "park", spent: true };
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
// humanLine (a line only the human types stands: true, or what the human picks or types); refusal (a function giving the finishing verb pb refused on this same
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
  if (facts.humanLine === true || typeof facts.humanLine === "string") return { kind: "human-line", why: `pb handed the human a line only they type${typeof facts.humanLine === "string" ? ` (${facts.humanLine.replace(/\.$/, "")})` : ""}` };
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

// The causes a parked unit is offered again for, each offered once: pb unit switch records the cause it took the unit up
// for on the unit (entry.offered, kept when it is parked again), and no route offers it again for a cause already
// offered, so status never cycles on a unit that comes back parked the same (live, 2026-12-17: unit 008's Mend had nothing
// to change, and each time pb parked it, status at once offered it again). pb's own failure is a cause by its kind
// (entry.failureKey), never its words, which an agent's text changes on each try.
export const failureCause = (entry) => `failure:${entry?.failureKey ?? entry?.failure ?? "unknown"}`;
export const buildCause = (build) => `build:${build}`;
export const baseCause = (tip) => `base:${tip}`;
export const offeredFor = (entry, cause) => (Array.isArray(entry?.offered) ? entry.offered : []).includes(cause);

// The inputs a take-up of a parked unit runs on: its head, the base it holds and pb's build. A route pb takes a unit up on
// by its own judgement (a draft, a gate pb answers, a settle, a merge review) is spent for these inputs: back parked on the
// same ones, the same route lands the same way, so only a changed input (the base moved in, pb changed, the human answered,
// which is a route of its own) takes it up again (live, 2026-12-26, pb gap 18: T12c1 went round G:publish, park and switch).
export const takeUpInputs = (entry, build) => `${entry?.head ?? ""}:${entry?.baseSha ?? entry?.baseTip ?? ""}:${build ?? ""}`;

// Whether a unit set aside for pb's own failure is taken up again on its own, not yet the human's decision: once per kind
// of failure, as a rerun on the same failure is futile.
export const retryLater = (entry) => entry.selfFault === true && entry.goOn !== true && !offeredFor(entry, failureCause(entry));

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

// The one rule a parked unit is taken up again by, futility's (a rerun on inputs already tried refuses the same way): only
// for a cause it was not tried for yet. The causes, in order: pb's own failure, once per kind (retryLater); a new pb build
// (retryOnNewBuild); its base moved over its own files (retryOnNewBase). context: { build, baseMove } (baseMove may be a
// function, read only when the causes before it do not hold). Returns { route, cause }, or null.
export function retryCause(entry, ledger, { build, baseMove } = {}) {
  if (entry?.kind === "decision" && retryLater(entry)) return { route: "retry-later", cause: failureCause(entry) };
  if (retryOnNewBuild(entry, ledger, build)) return { route: "new-build", cause: buildCause(build) };
  const move = typeof baseMove === "function" ? baseMove() : baseMove;
  if (retryOnNewBase(entry, ledger, move)) return { route: "new-base", cause: baseCause(move.tip) };
  return null;
}

// The loop guard (shared-node/auto-loop.mjs keeps the marker): a state told STALL_AFTER times is a loop, in a row or in a
// cycle between states, each source (the Stop hook, pb status --action) counting its own tellings. A chain of new states
// moves, however long. Why the marker shows a loop on the state as it is now (fingerprint), or null.
export function loopWhy(marker, fingerprint) {
  const told = Array.isArray(marker?.history) ? marker.history : [];
  const most = Math.max(...["stop", "status"].map((source) => told.filter((one) => one === `${source}:${fingerprint}`).length));
  return stalled(most) ? `pb named the same step on the same state ${most} times and the run did not move` : null;
}

// The loop hold the marker shows on the state as it is now (fingerprint), or null.
export function loopHoldFrom(marker, fingerprint) {
  const why = loopWhy(marker, fingerprint);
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
  const said = typeof pause.why === "string" ? `The run holds: ${pause.why}. No new stage starts. Nothing was pushed. Tell the human that in plain words, then end the turn.` : `The run is ${hold.why}: no new stage starts. Nothing was pushed. Tell the human in plain words that the run is paused and that it goes on when they say go on, then end the turn.`;
  return { ...run, paused: true, humanHolds: waits, nothingCanGoOn: waits, action: said };
}

// The next step is this session's: no stage runs, an action stands, and no other session owns the run.
export const forSession = (run, sessionId) => run.running !== true && run.action !== null && run.action !== undefined && (run.owner === null || run.owner === undefined || run.owner === sessionId);

// Under auto, work can move: the step is this session's and the human holds nothing. The Stop hook blocks a turn's end and
// the gate denies AskUserQuestion on exactly this.
export const workCanMove = (run, sessionId) => forSession(run, sessionId) && run.humanHolds !== true;

// The Stop hook under auto, told the run and how many times in a row it told this state: "end" lets the turn end, "block"
// tells the next step, "reread" reads the run again (afterLoop decides then). A session that keeps ending its turn on its
// own step is pb's own fault, never the human's question: the loop hold sets the unit aside, and past twice the loop limit
// the turn just ends, for pb watch to resume.
export function autoTurnEnd({ run, sessionId, count }) {
  if (!workCanMove(run, sessionId)) return "end";
  if (stalled(count - 1)) return "end";
  if (stalled(count)) return "reread";
  return "block";
}

// At the loop limit the run is read again: the loop's hold may have set the unit aside (block with the new step), or left
// nothing but the human's queue (end).
export function afterLoop(run, sessionId) {
  if (!forSession(run, sessionId)) return "end";
  return run.humanHolds === true ? "end" : "block";
}
