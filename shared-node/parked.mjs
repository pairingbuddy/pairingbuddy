// The parked units: units pb set aside while they wait on the human (their G:publish approval, a decision, a [HUMAN] task),
// so the work goes on. Each lives in .pairingbuddy/parked/<id>/ as a root of its own: its .pairingbuddy/run/ is the unit's
// run folder moved there whole (unit.json, the run, the PR draft), and parked.json says what it waits on. Its branch stays
// in git where it was. Nothing parked is pushed or posted. Node built-ins and git only.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { planFileOf } from "./plan-store.mjs";
import { remoteOf } from "./git-files.mjs";
import { answeredGate, appendGuidance, gatesFor, guidanceIn } from "./gates.mjs";
import { CRASH_FILE } from "./crash.mjs";
import { movableNow } from "./movable.mjs";
import { conflictsPastTasks, isConflictMendTitle, mendRouteFor, nothingToMendAt, pendingMendMerge, tasksForConflicts } from "./unit-end.mjs";
import { statedType } from "./stated-type.mjs";
import STAGES from "./stages-contract.mjs";
import { answeredQuestions } from "./questions.mjs";
import { offeredFor, retryCause } from "./auto-route.mjs";
import { parsePlan } from "./plan.mjs";
import { HUMAN_WAIT_FILE } from "./human-wait.mjs";
import { pbBuild } from "./pb-build.mjs";
import { skippedPlanUnits } from "./route-skip.mjs";
import { autoAnswersGate, autoGateCause, autoPublishCause, autoPublishes, firstPendingTask, humanTaskStanding, isHeld, mergeReviewCause, parkedAnswers, parkedRoute, parkedWait, publishStanding, replyWord, reviewsMerge, settleCause, settlesItself, staleRoute } from "./parked-view.mjs";
import { autoNow } from "./session-mode.mjs";
import { unitSuites } from "./full-suite.mjs";
import { recheckCause, staleCause, staleStop } from "./stale-stop.mjs";
import { readReady } from "./ready-stamp.mjs";
import { humanCommand, taskDoneCommand } from "./verbs.mjs";
import { staysInRun } from "./parked-paths.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";
import { slug } from "./unit-names.mjs";

export const PARKED_DIR = [".pairingbuddy", "parked"];
const ENTRY = "parked.json";
// What a unit taken up again carries from its parked entry, so parking it again keeps its place in the queue.
const PLACE = "parked-place.json";

export const parkedDirOf = (root) => join(root, ...PARKED_DIR);
// The parked unit's own root: its .pairingbuddy/run/ is the unit's run folder, so pb's readers of a root read it as is.
export const parkedRootOf = (root, id) => join(parkedDirOf(root), id);
const runOf = (root) => join(root, ".pairingbuddy", "run");
// The session's task.json is the open unit's: it goes with the unit when it is parked and comes back with it, so a unit
// taken up never finds another unit's task there (live, 2026-12-16: a Mend run took the parked unit's publish text).
const taskJsonOf = (root) => join(root, ".pairingbuddy", "task.json");
export const parkedLedgerPath = (root, id) => join(runOf(parkedRootOf(root, id)), "task", "ledger.json");
export const parkedUnitPath = (root, id) => join(runOf(parkedRootOf(root, id)), "unit.json");
// The refusal the unit was set aside on, kept with its run folder: a line only the human types (human-wait.mjs).
export const parkedRefusalPath = (root, id) => join(runOf(parkedRootOf(root, id)), HUMAN_WAIT_FILE);

// What the ask about a parked unit reads beside its entry and ledger (parked-view.mjs parkedWait): pb's build now, the
// refusal it was set aside on, and the plan, for its name.
// A unit opened from its pull request has no plan of its own: the plan the other units or the open one name is the one.
// auto: pb's verdict for the session now (session-mode.mjs autoNow: the open run's, else the session's record), read when
// not given; the human answering a parked unit passes false, so their answer is never taken for pb's.
export function parkedContext(root, entry, { auto } = {}) {
  const plan = [entry.plan, ...parkedEntries(root).map((other) => other.plan), jsonOr(join(runOf(root), "unit.json"), null)?.plan].find((path) => typeof path === "string" && path !== "" && !path.startsWith("/") && !path.split(/[\\/]/).includes(".."));
  let planText = null;
  try {
    if (plan !== undefined) planText = readFileSync(planFileOf(root, plan), "utf8");
  } catch {
    planText = null;
  }
  const own = typeof entry.id === "string";
  const unit = own ? jsonOr(parkedUnitPath(root, entry.id), null) : null;
  const stale = own ? staleStopOf(root, entry, jsonOr(parkedLedgerPath(root, entry.id), null), unit) : null;
  return { build: pbBuild(), baseMove: baseMoveOf(root, entry), heldBase: heldBaseLift(root, entry) !== null, refusal: own ? jsonOr(parkedRefusalPath(root, entry.id), null) : null, plan, planText, unit, parked: parkedUnitNames(root), stale, auto: auto ?? autoNow(root, null), ...stackFacts(root, entry) };
}

// ---------- units held on an unpublished root ----------
// A unit stacked on a local branch waits for the unit under it to publish: pb publish refuses it until then (live: four
// units were held on one stopped early unit, each "until it is published", and nothing routed back to it). The root, the
// topmost unpublished unit of that stack, is pb's to move first (parking.mjs); the units on it wait on it by name and are
// taken up once the unit they stack on is published (retargetChildren in cli/pb.mjs records parentPublished).

const openUnitRecord = (root) => jsonOr(join(runOf(root), "unit.json"), null);

// The unpublished unit at the top of the local stack under entry, or null when it stacks on nothing unpublished. A parent
// that is open, or not parked, ends the walk: it is the root as far as pb can tell.
export function unpublishedRootOf(entry, entries) {
  let current = entry;
  const seen = new Set();
  while (current?.stackedOn?.local === true && typeof current.stackedOn.unit === "string" && !seen.has(current.stackedOn.unit)) {
    const name = current.stackedOn.unit;
    seen.add(name);
    const parent = entries.find((other) => other.unit === name);
    if (parent === undefined || parent.stackedOn?.local !== true) return name;
    current = parent;
  }
  return null;
}

// Whether other units stack on entry's branch while it is unpublished: parked ones, or the open one.
export function holdsUpOf(entry, entries, open) {
  if (typeof entry?.unit !== "string") return false;
  const on = (other) => other?.stackedOn?.local === true && other.stackedOn.unit === entry.unit;
  return entries.some((other) => other.id !== entry.id && on(other)) || on(open);
}

// The unit it stacked on locally, now published (retargetChildren records it), until pb took it up for that once.
export const parentPublishedCause = (entry) => `parent-published:${entry?.parentPublished?.pr ?? entry?.parentPublished?.at ?? ""}`;
export function parentPublishedOf(entry) {
  const published = entry?.parentPublished;
  if (typeof published?.unit !== "string" || entry.kind === "human-task" || offeredFor(entry, parentPublishedCause(entry))) return null;
  return published.unit;
}

// What the parking rule and the views read of entry's stack: holdsUp (a root other units wait on), waitsOn (the unpublished
// root it waits on) and parentPublished (the unit it stacked on, published since).
function stackFacts(root, entry) {
  const entries = parkedEntries(root);
  const waitsOn = entry.stackedOn?.local === true ? unpublishedRootOf(entry, entries) : null;
  const parentPublished = parentPublishedOf(entry);
  return { holdsUp: waitsOn === null && holdsUpOf(entry, entries, openUnitRecord(root)), ...(waitsOn === null ? {} : { waitsOn }), ...(parentPublished === null ? {} : { parentPublished }) };
}

// The parked unit's stop judged at its branch's HEAD (stale-stop.mjs staleStop), or null with no stop to judge. Its run's
// uncommitted work was put away when it was parked, so its tree counts as clean; conflicts still marked on its branch hold
// it apart from this (movable.mjs conflictsLeft). The checkout's ready stamp is the root's (ready-stamp.mjs): a red suite on
// a resolution error is stale once the setup ran after the unit was parked.
export function staleStopOf(root, entry, ledger, unit) {
  const held = ledger?.stop ?? entry?.stopRecord ?? null;
  if (held === null || entry?.kind !== "decision" || typeof entry.branch !== "string") return null;
  const head = gitOr(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${entry.branch}`]);
  if (head === null || head === "") return null;
  const headTree = gitOr(root, ["rev-parse", "--verify", "--quiet", `${head}^{tree}`]);
  const stopHead = held.inputs?.head ?? ledger?.stage?.inputs?.head ?? null;
  return staleStop({ held, stopHead, head, headTree, suites: unitSuites(unit, ledger?.tests?.full), clean: true, marked: [], ready: readReady(root), stoppedAt: entry.parkedAt ?? null });
}

// What stays in the root's run/ when a unit is parked: the repo's own files and the session's, not the unit's. The same rule
// tells which paths a parked unit's text names under its parked copy (parked-paths.mjs).
const stays = staysInRun;

const jsonOr = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
};

// Every entry under parked/, oldest first: the id starts with its place in the queue.
function allEntries(root) {
  const dir = parkedDirOf(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((id) => existsSync(join(dir, id, ENTRY)))
    .sort()
    .map((id) => ({ ...jsonOr(join(dir, id, ENTRY), {}), id }));
}

// The parked units, oldest first. A unit pb settled with no green work to publish (settled) waits in no queue any more.
export const parkedEntries = (root) => allEntries(root).filter((entry) => !isSettled(entry));

// The units pb settled in auto mode with no green work to publish: each keeps its parked copy and its branch, and its
// settled record ({ at, why, doubt }) is the doubt pb status shows for the end review.
const isSettled = (entry) => entry?.settled !== null && typeof entry?.settled === "object";
export const settledEntries = (root) => allEntries(root).filter(isSettled);
export const markSettled = (root, id, settled) => writeEntry(root, id, () => ({ settled }));

// The retired units: parked units taken out of the queue for good (pb unit drop), kept for the report under
// .pairingbuddy/retired/<id>/ as they were parked, their parked.json carrying retired: { at, why, by } (by: "pb" under auto,
// else "human"). Nothing is deleted: the branch and its commits stay where they were, and nothing is pushed.
export const RETIRED_DIR = [".pairingbuddy", "retired"];
export const retiredRootOf = (root, id) => join(root, ...RETIRED_DIR, id);
export function retireEntry(root, id, retired) {
  writeEntry(root, id, () => ({ retired }));
  const dir = join(root, ...RETIRED_DIR);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, ".gitignore"), "*\n", { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  rmSync(retiredRootOf(root, id), { recursive: true, force: true });
  renameSync(parkedRootOf(root, id), retiredRootOf(root, id));
}

// A plan unit the session set aside with a skip (route-skip.mjs) counts as parked for the plan: pb looks past it.
export const parkedUnitNames = (root) => [...parkedEntries(root).map(({ unit }) => unit).filter((name) => typeof name === "string"), ...skippedPlanUnits(root)];
// The parked units waiting on the human for more than their approval: what depends on them waits too (shared-node/plan.mjs).
// A decision on green code (its last task ended green, nothing after) blocks none of its dependants: they stack on it.


function nextPlace(root) {
  const used = readdirSync(parkedDirOf(root)).map((id) => Number.parseInt(id, 10)).filter(Number.isFinite);
  return used.length === 0 ? 1 : Math.max(...used) + 1;
}

// Moves the open unit's run folder into a new parked entry with record as its parked.json; returns the entry's id. A unit
// taken up from the queue before keeps its place there.
export function parkRun(root, record) {
  const dir = parkedDirOf(root);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, ".gitignore"), "*\n", { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const from = runOf(root);
  const kept = jsonOr(join(from, PLACE), null);
  const place = Number.isFinite(kept?.place) ? kept.place : nextPlace(root);
  const id = `${String(place).padStart(3, "0")}-${slug(record.unit ?? record.branch)}`;
  const to = runOf(parkedRootOf(root, id));
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) if (!stays(name)) renameSync(join(from, name), join(to, name));
  if (existsSync(taskJsonOf(root))) renameSync(taskJsonOf(root), taskJsonOf(parkedRootOf(root, id)));
  rmSync(join(from, PLACE), { force: true });
  const offered = Array.isArray(kept?.offered) && kept.offered.length > 0 ? { offered: kept.offered } : {};
  writeFileSync(join(parkedRootOf(root, id), ENTRY), `${JSON.stringify({ ...record, ...offered, id, place, parkedAt: kept?.parkedAt ?? new Date().toISOString() }, null, 2)}\n`);
  return id;
}

// The cause a parked unit is taken up for (auto-route.mjs failureCause, buildCause, baseCause, or a mend or approval at its
// head), recorded on its entry: unparked and parked again, it keeps the record, and no route offers it again for that cause.
export function recordOffer(root, id, cause) {
  if (typeof cause !== "string" || cause === "") return;
  writeEntry(root, id, (entry) => (offeredFor(entry, cause) ? {} : { offered: [...(Array.isArray(entry.offered) ? entry.offered : []), cause] }));
}

// A unit not open yet whose first task is a [HUMAN] task, queued for the human while later units that do not depend on it
// are built: an entry with no run folder and no branch. Returns its id, or the one it already has.
export function queueHumanTask(root, { unit, plan, title }) {
  const known = parkedEntries(root).find((entry) => entry.unit === unit);
  if (known) return known.id;
  const dir = parkedDirOf(root);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, ".gitignore"), "*\n", { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const place = nextPlace(root);
  const id = `${String(place).padStart(3, "0")}-${slug(unit)}`;
  mkdirSync(parkedRootOf(root, id), { recursive: true });
  writeFileSync(join(parkedRootOf(root, id), ENTRY), `${JSON.stringify({ unit, plan, branch: null, kind: "human-task", why: `its first task, "${title}", is a human task`, id, place, parkedAt: new Date().toISOString() }, null, 2)}\n`);
  return id;
}

// Moves a parked unit's run folder back into the root's run/ and removes the entry; returns what parked.json held. The
// notes the human left the unit while it was parked (a redo's) join the root's guidance first, so its steps read them.
export function unparkRun(root, id) {
  const entry = readEntry(root, id);
  const notes = guidanceIn(parkedRootOf(root, id));
  if (notes.length > 0) appendGuidance(root, notes);
  const from = runOf(parkedRootOf(root, id));
  const to = runOf(root);
  mkdirSync(to, { recursive: true });
  try {
    writeFileSync(join(to, ".gitignore"), "*\n", { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  for (const name of existsSync(from) ? readdirSync(from) : []) {
    if (stays(name) && existsSync(join(to, name))) continue;
    rmSync(join(to, name), { recursive: true, force: true });
    renameSync(join(from, name), join(to, name));
  }
  if (existsSync(from)) writeFileSync(join(to, PLACE), JSON.stringify({ place: entry.place, parkedAt: entry.parkedAt, ...(Array.isArray(entry.offered) ? { offered: entry.offered } : {}) }));
  // A rename keeps the parked ledger's old write time, and the views read that time as when the run last moved: the unit
  // taken up is the run moving now, so a switch never reads as a run nothing moved for long (shared-node/stranded.mjs).
  const ledger = join(to, "task", "ledger.json");
  if (existsSync(ledger)) utimesSync(ledger, new Date(), new Date());
  // The unit's own task.json, or none: whatever the root held is not this unit's.
  rmSync(taskJsonOf(root), { force: true });
  if (existsSync(taskJsonOf(parkedRootOf(root, id)))) renameSync(taskJsonOf(parkedRootOf(root, id)), taskJsonOf(root));
  rmSync(parkedRootOf(root, id), { recursive: true, force: true });
  return entry;
}

export function readEntry(root, id) {
  const path = join(parkedRootOf(root, id), ENTRY);
  if (!/^[\w.-]+$/.test(String(id)) || !existsSync(path)) return null;
  return { ...jsonOr(path, {}), id };
}

export function writeEntry(root, id, change) {
  const entry = readEntry(root, id);
  const { id: _id, ...rest } = { ...entry, ...change(entry) };
  writeFileSync(join(parkedRootOf(root, id), ENTRY), `${JSON.stringify({ ...rest, id }, null, 2)}\n`);
}

const gitOr = (root, args) => {
  try {
    return execFileSync("git", args, { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};

// A local stack parent whose branch moved past what the entry was built on: the entry needs restacking onto it.
function parentMoved(root, entry) {
  if (entry.stackedOn?.local !== true || typeof entry.head !== "string") return false;
  const tip = gitOr(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${entry.stackedOn.branch}`]);
  if (tip === null || tip === "") return false;
  return gitOr(root, ["merge-base", "--is-ancestor", tip, entry.head]) === null;
}

const lines = (text) => (text ?? "").split("\n").filter(Boolean);

// The base's move since the unit was parked on entry.baseTip: { tip, touched } (touched: the base's change holds a file the
// unit changed), or null when the base did not move or the entry kept no tip. Read from the last fetch, never fetched here.
export function baseMoveOf(root, entry) {
  if (typeof entry?.baseTip !== "string" || typeof entry.base !== "string" || typeof entry.branch !== "string") return null;
  const tip = gitOr(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remoteOf(root)}/${entry.base}`]);
  if (tip === null || tip === "" || tip === entry.baseTip) return null;
  const fork = gitOr(root, ["merge-base", entry.baseTip, entry.branch]);
  const unitFiles = new Set(fork === null ? [] : lines(gitOr(root, ["diff", "--name-only", fork, entry.branch])));
  return { tip, touched: lines(gitOr(root, ["diff", "--name-only", entry.baseTip, tip])).some((file) => unitFiles.has(file)) };
}

// A hold waits for something, and what a held unit waits for most often comes with its base (a fix merged there): a hold
// that stood still while its base moved would wait on a step that already happened (live, 2026-12-26: T12c3 waited for the
// base merge that brings a fix the base had held for days, and nothing took the base in). So a held unit whose base moved
// since the hold was set, with a tip its branch does not hold yet, is taken up once per hold: pb unit switch takes the base
// in and the unit tries again. A new hold set after that try waits for the next move. Read from the last fetch, never
// fetched here. { tip, cause }, or null.
export const heldBaseCause = (entry) => `held-base:${entry?.hold?.at ?? ""}`;
// A unit stacked on another unit's local branch reads that branch (a Mend that lands there, say), never a remote copy.
export const heldBaseRef = (root, entry) => (entry?.stackedOn?.local === true ? `refs/heads/${entry.base}` : `refs/remotes/${remoteOf(root)}/${entry.base}`);
export function heldBaseLift(root, entry) {
  if (!isHeld(entry) || typeof entry.base !== "string" || typeof entry.branch !== "string") return null;
  if (offeredFor(entry, heldBaseCause(entry))) return null;
  // Held on a local base with no tip recorded: no move can be told from one.
  if (entry.stackedOn?.local === true && typeof entry.hold.baseTip !== "string") return null;
  const tip = gitOr(root, ["rev-parse", "--verify", "--quiet", heldBaseRef(root, entry)]);
  if (tip === null || tip === "" || tip === (entry.hold.baseTip ?? entry.baseTip ?? null)) return null;
  if (gitOr(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${entry.branch}`]) === null) return null;
  return gitOr(root, ["merge-base", "--is-ancestor", tip, entry.branch]) === null ? { tip, cause: heldBaseCause(entry) } : null;
}

// The cause the parking rule would take this parked unit up for now (entryFacts' cause), or null: what pb unit switch
// records on it (recordOffer).
export function offerCause(root, entry) {
  let units = null;
  try {
    const { planText } = parkedContext(root, entry);
    units = planText === null ? null : parsePlan(planText).units;
  } catch {
    units = null;
  }
  return entryFacts(root, entry, units).cause ?? null;
}

const pendingTasks = (planUnit) => (planUnit?.tasks ?? []).filter(({ checked, skipped }) => !checked && !skipped);

// How many plan units with work left depend on this one, directly or down a chain of Depends on lines (a unit depends only
// on an earlier one, so one pass finds the chain): what waits for it to finish.
function dependentsOf(units, name) {
  const below = new Set([name]);
  let count = 0;
  for (const unit of units ?? []) {
    if (!unit.dependsOn || !below.has(unit.dependsOn)) continue;
    below.add(unit.unit);
    if (pendingTasks(unit).length > 0) count += 1;
  }
  return count;
}

// What the parking rule (parking.mjs) reads of a parked entry: whether it waits on the human, whether its G:publish was
// answered, whether it needs work (an answer to settle, a task added to it, a parent that moved) and which (work), its
// local parent, how many later units depend on it (dependents), and queued for a unit never opened, only queued for its
// first [HUMAN] task, which is no unfinished work. units: the plan's parsed units, or null when the plan does not read.
// auto: pb's verdict for the session now (parkedContext's), read when not given.
export function entryFacts(root, entry, units, { auto: given } = {}) {
  const ledger = jsonOr(parkedLedgerPath(root, entry.id), null);
  const auto = isHeld(entry) ? false : (given ?? autoNow(root, null));
  const unitFile = jsonOr(parkedUnitPath(root, entry.id), null);
  // pb's build now: a take-up pb makes on its own judgement is spent for the inputs it ran on (auto-route.mjs takeUpInputs).
  const build = pbBuild();
  const first = pendingTasks(units?.find((unit) => unit.unit === entry.unit))[0];
  const parent = entry.stackedOn?.local === true ? entry.stackedOn.unit : null;
  const queued = entry.kind === "human-task" && typeof entry.branch !== "string" ? { queued: true } : {};
  const facts = { id: entry.id, unit: entry.unit, kind: entry.kind, parent, waiting: false, approved: false, needsWork: false, dependents: dependentsOf(units, entry.unit), ...queued };
  const stack = stackFacts(root, entry);
  // The unit it stacked on locally is published now: pb takes it up once to take that base in and go on, whatever held it
  // for that (a hold of the session's, a refused publish, a draft not sent), as a held unit's base move does (heldBaseLift).
  if (stack.parentPublished !== undefined && (entry.kind !== "publish" || auto)) return { ...facts, waiting: false, approved: entry.kind === "publish", cause: parentPublishedCause(entry), route: "parent-published" };
  // A hold the session set for the human (pb unit park --hold) stands over every route (parked-view.mjs isHeld).
  // Its base moved since the hold was set: pb takes it up once to take the base in and try again (heldBaseLift).
  if (isHeld(entry)) {
    const lifted = heldBaseLift(root, entry);
    return lifted === null ? { ...facts, waiting: true, held: true } : { ...facts, needsWork: true, work: "base", cause: lifted.cause, route: "held-base" };
  }
  if (entry.kind === "publish") {
    // The one rule the human's view reads too (parked-view.mjs publishStanding): a unit pb does not take up for its
    // approval or for work waits on the human, whether or not its ledger still holds the G:publish question. Taken up for
    // this work, or to go out, at this very head already, and back unchanged, it waits on the human too (offeredFor).
    const standing = publishStanding(entry, ledger, { answered: answeredQuestions(unitFile).length > 0, first, parentMoved: parentMoved(root, entry) });
    const route = standing.needsWork ? "work" : standing.approved ? "approved" : null;
    // Stacked on an unpublished root, its publish would be refused: it waits on that root, which pb takes up first.
    if (route === null && stack.waitsOn !== undefined && autoPublishes(entry, ledger, { auto, unit: unitFile, build })) return { ...facts, waiting: true, waitsOn: stack.waitsOn };
    // In auto mode a unit that waits only on its approval goes out as a draft (parked-view.mjs autoPublishes): pb takes
    // it up as it takes an approved one, once per head.
    if (route === null && autoPublishes(entry, ledger, { auto, unit: unitFile, build })) return { ...facts, waiting: false, approved: true, needsWork: false, cause: autoPublishCause(entry, build), route: "auto-publish" };
    // Held only by files resolved by hand that pb never reviewed: under auto, or at the human's pick, pb takes it up to
    // review them (parked-view.mjs reviewsMerge), work of the kind a Mend is, once per head.
    if (route === null && reviewsMerge(entry, ledger, { auto, unit: unitFile, build })) return { ...facts, waiting: false, approved: false, needsWork: true, work: "mend", cause: mergeReviewCause(entry, build), route: "merge-review" };
    return { ...facts, waiting: standing.waiting, approved: standing.approved, needsWork: standing.needsWork, ...(standing.work !== null ? { work: standing.work } : {}), ...(standing.cause !== null ? { cause: standing.cause } : {}), ...(route !== null ? { route } : {}) };
  }
  if (entry.kind === "decision") {
    // In auto mode a gate question pb answers itself under auto is pb's (parked-view.mjs autoAnswersGate), once per head.
    if (autoAnswersGate(entry, ledger, { auto, build, refusal: jsonOr(parkedRefusalPath(root, entry.id), null) })) return { ...facts, waiting: false, retryLater: false, rebuilt: false, green: entry.green === true, cause: autoGateCause(entry, ledger.needsHuman.gate, build), route: "auto-gate" };
    // pb's own failure, a new pb build or a base moved over the unit's own files takes it up again on its own, once per
    // cause, before it counts as the human's decision (auto-route.mjs retryCause, the futility rule); only then does it
    // wait on them.
    const found = retryCause(entry, ledger, { build, baseMove: () => baseMoveOf(root, entry) });
    // A stop whose cause is gone at the unit's HEAD is pb's to clear, or to recheck with a run there: nobody is asked.
    // Once pb cleared it (staleCleared), the one predicate below releases it like a go-on.
    const judgesStale = found === null && entry.goOn !== true && entry.staleCleared === undefined;
    const staleJudged = judgesStale ? staleStopOf(root, entry, ledger, unitFile) : null;
    const stale = judgesStale ? staleRoute(entry, staleJudged) : null;
    if (stale !== null) {
      const staleOffer = staleJudged === null ? {} : { cause: stale === "recheck" ? recheckCause(staleJudged) : staleCause(staleJudged) };
      return { ...facts, waiting: false, retryLater: false, rebuilt: false, green: entry.green === true, ...staleOffer, route: stale };
    }
    // In auto mode a hold of pb's own with no retry cause left is pb's to settle (parked-view.mjs settlesItself), last of all.
    // A root other units stack on is settled past a stop of pb's own; a unit stacked on an unpublished root never is.
    if (found === null && settlesItself(entry, ledger, { refusal: jsonOr(parkedRefusalPath(root, entry.id), null), auto, build, holdsUp: stack.holdsUp, waitsOn: stack.waitsOn })) return { ...facts, waiting: false, retryLater: false, rebuilt: false, green: entry.green === true, settles: true, cause: settleCause(entry, build), route: "settle" };
    const later = found?.route === "retry-later";
    const rebuilt = found !== null && !later;
    // It waits exactly when pb unit switch would bring it back still held (movable.mjs, the one predicate).
    const waiting = !movableNow(parkedMoveState(root, entry, ledger, rebuilt));
    const cause = found?.cause ?? null;
    // The route pb takes it up on, named for pb status (parked-view.mjs ROUTES).
    const route = waiting ? null : found?.route ?? (entry.goOn === true ? "go-on" : entry.staleCleared !== undefined ? "stale-stop" : "free");
    return { ...facts, waiting, retryLater: later, rebuilt, green: entry.green === true, ...(cause !== null && !waiting ? { cause } : {}), ...(route !== null ? { route } : {}), ...(waiting && stack.waitsOn !== undefined ? { waitsOn: stack.waitsOn } : {}) };
  }
  if (entry.kind === "human-task") {
    // A [HUMAN] task whose unit depends on units not done yet is later: not the human's now, and not taken up either.
    const standing = humanTaskStanding(entry, units, parkedUnitNames(root));
    return { ...facts, waiting: standing.waiting, ...(standing.later.length > 0 ? { later: true } : {}), ...(standing.ticked ? { route: "ticked" } : {}) };
  }
  const waiting = !movableNow(parkedMoveState(root, entry, ledger, false));
  return { ...facts, waiting, ...(waiting || entry.kind !== "aside" ? {} : { route: "aside" }) };
}

// What the one predicate (movable.mjs) reads of a parked unit: its entry, its run's ledger, the gate the human answered
// that still blocks, the refusal it was set aside on and a recorded crash, all from its parked copy.
function parkedMoveState(root, entry, ledger, rebuilt) {
  const answered = ledger === null || !ledger.stages ? undefined : answeredGate(gatesFor(STAGES, ledger.taskType), ledger);
  const crashed = existsSync(join(runOf(parkedRootOf(root, entry.id)), "task", CRASH_FILE));
  // The markers are on its branch, which is not checked out while it is parked.
  const unitFile = jsonOr(parkedUnitPath(root, entry.id), null);
  const onBranch = unitFile !== null && typeof entry.branch === "string";
  const conflictsLeft = onBranch && conflictsPastTasks(root, unitFile, tasksForConflicts(root, unitFile), { ref: entry.branch }).length > 0;
  // A G:type question on a Mend whose type pb pins is pb's to answer (unit-end.mjs mendRouteFor): pb unit switch does.
  const atType = onBranch && ledger?.needsHuman?.gate === "G:type";
  const merge = atType ? pendingMendMerge(root, unitFile, { ref: entry.branch }) : null;
  // A conflict Mend with nothing left to resolve on its branch is pinned too: it only verifies (unit-end.mjs mendTaskType).
  const nothingLeft = atType && isConflictMendTitle(String(ledger.task ?? "").split("\n\n")[0]) && nothingToMendAt(root, entry.branch);
  const typePinned = (merge !== null || nothingLeft) && mendRouteFor({ ledger, merge, stated: statedType(ledger.task, STAGES.migratedTypes), nothingLeft }) !== null;
  return { entry, ledger, answered: answered === undefined ? undefined : { answer: answered.answer, gate: answered.name }, refusal: jsonOr(parkedRefusalPath(root, entry.id), null), crashed, rebuilt, conflictsLeft, typePinned };
}

// The lines the human types to answer a parked unit, each whole as it stands: none while it waits on nobody, a [HUMAN]
// task's pb human task done once they did it, and none for a rework, whose words are theirs (/pb-questions takes them).
// Only the answers the ask offers are lines: one that would replay the same failure (go-on on a stop a rerun repeats) is
// none, and what the human types in their own words goes through /pb-questions.
export function parkedAnswerLines(root, entry) {
  const ledger = jsonOr(parkedLedgerPath(root, entry.id), null);
  const context = parkedContext(root, entry);
  const wait = parkedWait(entry, ledger, context);
  if (wait === null) return [];
  if (entry.kind === "human-task") {
    const task = context.planText === null ? undefined : firstPendingTask(parsePlan(context.planText).units, entry.unit);
    return task?.human === true ? [taskDoneCommand(root, context.plan, task.title)] : [];
  }
  const shown = new Set(wait.options.map((option) => replyWord(wait, option)));
  return parkedAnswers(entry, ledger, context).filter((answer) => answer !== "rework" && (entry.kind !== "decision" || shown.has(answer))).map((answer) => humanCommand(root, `parked ${entry.id} ${answer}`));
}
