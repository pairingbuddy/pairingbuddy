// The parked units: units pb set aside while they wait on the human (their G:publish approval, a decision, a [HUMAN] task),
// so the work goes on. Each lives in .pairingbuddy/parked/<id>/ as a root of its own: its .pairingbuddy/run/ is the unit's
// run folder moved there whole (unit.json, the run, the PR draft), and parked.json says what it waits on. Its branch stays
// in git where it was. Nothing parked is pushed or posted. Node built-ins and git only.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { planFileOf } from "./plan-store.mjs";
import { answeredGate, appendGuidance, gatesFor, guidanceIn } from "./gates.mjs";
import { CRASH_FILE } from "./crash.mjs";
import { movableNow } from "./movable.mjs";
import { conflictsPastTasks, isConflictMendTitle, mendRouteFor, nothingToMendAt, pendingMendMerge, tasksForConflicts } from "./unit-end.mjs";
import { statedType } from "./stated-type.mjs";
import STAGES from "./stages-contract.mjs";
import { answeredQuestions } from "./questions.mjs";
import { baseCause, buildCause, failureCause, retryLater, retryOnNewBase, retryOnNewBuild } from "./auto-route.mjs";
import { parsePlan } from "./plan.mjs";
import { HUMAN_WAIT_FILE } from "./human-wait.mjs";
import { pbBuild } from "./pb-build.mjs";
import { firstPendingTask, humanTaskStanding, parkedAnswers, parkedRoute, parkedWait, publishStanding, replyWord } from "./parked-view.mjs";
import { humanCommand, taskDoneCommand } from "./verbs.mjs";
import { staysInRun } from "./parked-paths.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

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
export function parkedContext(root, entry) {
  const plan = [entry.plan, ...parkedEntries(root).map((other) => other.plan), jsonOr(join(runOf(root), "unit.json"), null)?.plan].find((path) => typeof path === "string" && path !== "" && !path.startsWith("/") && !path.split(/[\\/]/).includes(".."));
  let planText = null;
  try {
    if (plan !== undefined) planText = readFileSync(planFileOf(root, plan), "utf8");
  } catch {
    planText = null;
  }
  const own = typeof entry.id === "string";
  return { build: pbBuild(), baseMove: baseMoveOf(root, entry), refusal: own ? jsonOr(parkedRefusalPath(root, entry.id), null) : null, plan, planText, unit: own ? jsonOr(parkedUnitPath(root, entry.id), null) : null, parked: parkedUnitNames(root) };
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

// The parked units, oldest first: the id starts with its place in the queue.
export function parkedEntries(root) {
  const dir = parkedDirOf(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((id) => existsSync(join(dir, id, ENTRY)))
    .sort()
    .map((id) => ({ ...jsonOr(join(dir, id, ENTRY), {}), id }));
}

export const parkedUnitNames = (root) => parkedEntries(root).map(({ unit }) => unit).filter((name) => typeof name === "string");
// The parked units waiting on the human for more than their approval: what depends on them waits too (shared-node/plan.mjs).
// A decision on green code (its last task ended green, nothing after) blocks none of its dependants: they stack on it.
export const blockedUnitNames = (root) => parkedEntries(root).filter(({ kind, green }) => kind !== "publish" && kind !== "aside" && green !== true).map(({ unit }) => unit).filter((name) => typeof name === "string");

const slug = (text) => String(text ?? "unit").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "unit";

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

// The cause the open unit was just taken up for (auto-route.mjs failureCause, buildCause, baseCause, or a mend or approval
// at its head), recorded on it: parked again, it keeps the record, and no route offers it again for that cause.
export function recordOffer(root, cause) {
  if (typeof cause !== "string" || cause === "") return;
  const path = join(runOf(root), PLACE);
  const kept = jsonOr(path, null);
  if (kept === null) return;
  const offered = Array.isArray(kept.offered) ? kept.offered : [];
  if (!offered.includes(cause)) writeFileSync(path, JSON.stringify({ ...kept, offered: [...offered, cause] }));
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

const remoteOf = (root) => {
  const remote = jsonOr(join(root, ".pairingbuddy", "git-config.json"), null)?.remote;
  return typeof remote === "string" && remote !== "" ? remote : "origin";
};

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
export function entryFacts(root, entry, units) {
  const ledger = jsonOr(parkedLedgerPath(root, entry.id), null);
  const unitFile = jsonOr(parkedUnitPath(root, entry.id), null);
  const first = pendingTasks(units?.find((unit) => unit.unit === entry.unit))[0];
  const parent = entry.stackedOn?.local === true ? entry.stackedOn.unit : null;
  const queued = entry.kind === "human-task" && typeof entry.branch !== "string" ? { queued: true } : {};
  const facts = { id: entry.id, unit: entry.unit, kind: entry.kind, parent, waiting: false, approved: false, needsWork: false, dependents: dependentsOf(units, entry.unit), ...queued };
  if (entry.kind === "publish") {
    // The one rule the human's view reads too (parked-view.mjs publishStanding): a unit pb does not take up for its
    // approval or for work waits on the human, whether or not its ledger still holds the G:publish question. Taken up for
    // this work, or to go out, at this very head already, and back unchanged, it waits on the human too (offeredFor).
    const standing = publishStanding(entry, ledger, { answered: answeredQuestions(unitFile).length > 0, first, parentMoved: parentMoved(root, entry) });
    const route = standing.needsWork ? "work" : standing.approved ? "approved" : null;
    return { ...facts, waiting: standing.waiting, approved: standing.approved, needsWork: standing.needsWork, ...(standing.work !== null ? { work: standing.work } : {}), ...(standing.cause !== null ? { cause: standing.cause } : {}), ...(route !== null ? { route } : {}) };
  }
  if (entry.kind === "decision") {
    // pb's own failure (a stop past its reruns, a crash, a dead stage, a loop, a refusal) is tried again on its own, once per
    // kind of failure and up to AUTO_RETRIES times (shared-node/auto-route.mjs retryLater), before it counts as the human's
    // decision; only then does it wait on them.
    const later = retryLater(entry);
    // pb changed since the unit stopped, or its base moved over the unit's own files: it is taken up once more, once per
    // build, and once for a moved base, at the next boundary, before the human is asked (auto-route.mjs retryOnNewBuild, retryOnNewBase).
    const build = pbBuild();
    const onBuild = !later && retryOnNewBuild(entry, ledger, build);
    const move = later || onBuild ? null : baseMoveOf(root, entry);
    const onBase = move !== null && retryOnNewBase(entry, ledger, move);
    const rebuilt = onBuild || onBase;
    // It waits exactly when pb unit switch would bring it back still held (movable.mjs, the one predicate).
    const waiting = !movableNow(parkedMoveState(root, entry, ledger, rebuilt));
    const cause = later ? failureCause(entry) : onBuild ? buildCause(build) : onBase ? baseCause(move.tip) : null;
    // The route pb takes it up on, named for pb status (parked-view.mjs ROUTES).
    const route = waiting ? null : later ? "retry-later" : onBuild ? "new-build" : onBase ? "new-base" : entry.goOn === true ? "go-on" : "free";
    return { ...facts, waiting, retryLater: later, rebuilt, green: entry.green === true, ...(cause !== null && !waiting ? { cause } : {}), ...(route !== null ? { route } : {}) };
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

// The lines that answer the parked units with these ids, for the session to pass on: each unit's name, then its lines one
// per line, so each pastes as it stands. "" when none of them has a line to type.
export function parkedAnswerBlock(root, ids) {
  const groups = ids.map((id) => readEntry(root, id)).filter((entry) => entry !== null).map((entry) => ({ entry, lines: parkedAnswerLines(root, entry) })).filter(({ lines }) => lines.length > 0);
  if (groups.length === 0) return "";
  const rework = groups.some(({ entry }) => entry.kind === "publish") ? " (to have a unit waiting to publish reworked, they type what should change in /pb-questions)" : "";
  return `\nOr the human answers a parked unit by typing one of its lines${rework}:\n${groups.map(({ entry, lines }) => `${entry.unit ?? entry.id}:\n${lines.join("\n")}`).join("\n")}`;
}
