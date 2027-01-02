// The rework ledger (ARCHITECTURE.md, Rework limits): run/rework-ledger.json, { units: { <unit>: { entries, followUp?,
// carried? } | { of: <unit> } } }. One entry per task end of a unit, { task, kind: build | rework | follow-up, agents,
// findings, sent }, each finding a fingerprint (shared-node/rework-limits.mjs findingPrint). A follow-up unit holds only
// { of }: its task ends add to the unit it follows, under the same limits, so a follow-up never resets them. Like the
// drafts it is the project's: kept in the project's store (project-store.mjs), the main checkout's, so the follow-up reads
// it from its own worktree after the unit's is gone, and no run's or unit's end removes it (unit-files.mjs PROJECT_FILES).
import { existsSync, readFileSync } from "node:fs";
import { replaceFile, writePlanText } from "./plan-boxes.mjs";
import { planFileOf } from "./plan-store.mjs";
import { parsePlan, pendingTasks } from "./plan.mjs";
import { insertTaskInUnit, insertUnit, takeTasksOut } from "./plan-text.mjs";
import { REWORK_LEDGER_FILE, projectFileOf } from "./project-store.mjs";
import { ceilingReached, followUpName, followUpUnitText, pendingReworks } from "./rework-limits.mjs";
import { isOrderedWork, settleVerb } from "./questions.mjs";

export { REWORK_LEDGER_FILE };

// An older pb's ledger under a unit's own root joins the store's: a unit only one of them holds is taken as it is; for a
// unit both hold, the store's entries stay and each of the older copy's tasks the store lacks is added after them, its
// follow-up and what it carries kept when the store names none.
const unitsOf = (record) => (record?.units !== null && typeof record?.units === "object" ? record.units : {});
function mergeLedgers(store, own) {
  const units = { ...unitsOf(store) };
  for (const [key, older] of Object.entries(unitsOf(own))) {
    const kept = units[key];
    if (kept === undefined || !Array.isArray(older?.entries) || !Array.isArray(kept?.entries)) {
      units[key] = kept ?? older;
      continue;
    }
    const tasks = new Set(kept.entries.map(({ task }) => task));
    units[key] = { ...older, ...kept, entries: [...kept.entries, ...older.entries.filter(({ task }) => !tasks.has(task))] };
  }
  return { units };
}
const pathOf = (root) => projectFileOf(root, REWORK_LEDGER_FILE, mergeLedgers);

export function readReworkLedger(root) {
  try {
    const units = JSON.parse(readFileSync(pathOf(root), "utf8")).units;
    return units !== null && typeof units === "object" ? units : {};
  } catch {
    return {};
  }
}

const write = (root, units) => replaceFile(pathOf(root), `${JSON.stringify({ units }, null, 2)}\n`);

// The unit's name in the ledger: its plan unit, else its branch.
// Whether settling the unit's question as a rework keeps it as a doubt instead: pb's own rework past the ceiling.
export const ceilingKeeps = (root, unit, q) => !isOrderedWork(q) && ceilingReached(chainOf(readReworkLedger(root), ledgerKeyOf(unit)).entries, pendingReworks(unit) + 1);
// The settle verb an answered question names, the one pb question settle honours (a rework the ceiling keeps: keep), or null.
export const honouredVerb = (root, unit, q) => (settleVerb(q) === "rework" && ceilingKeeps(root, unit, q) ? "keep" : settleVerb(q));
export const ledgerKeyOf = (unit) => (typeof unit?.unit === "string" && unit.unit !== "" ? unit.unit : String(unit?.branch ?? ""));

// The unit's chain: the entries of the unit it is (or follows), its follow-up's name and the findings it carries.
export function chainOf(units, key) {
  const origin = typeof units[key]?.of === "string" ? units[key].of : key;
  const record = units[origin] ?? {};
  return { origin, isFollowUp: origin !== key, entries: Array.isArray(record.entries) ? record.entries : [], followUp: typeof record.followUp === "string" ? record.followUp : null, carried: Array.isArray(record.carried) ? record.carried : [] };
}

// G:task-end's round (deferredAtGate) on disk: its entry replaces one of the same task (a gate weighed again), and a
// follow-up the limits opened goes into the plan as its own unit, linked to the unit's chain. A plan pb cannot write the
// unit into opens no follow-up: what it carries stays in the unit's notes.
export function recordReworkRound(root, unit, { round, followUp = null }) {
  const units = readReworkLedger(root);
  const { origin } = chainOf(units, ledgerKeyOf(unit));
  const record = units[origin] ?? {};
  const entries = (Array.isArray(record.entries) ? record.entries : []).filter(({ task }) => task !== round.task);
  const next = { ...record, entries: [...entries, round] };
  if (followUp !== null && existsSync(planFileOf(root, unit.plan))) {
    const plan = planFileOf(root, unit.plan);
    try {
      writePlanText(plan, insertUnit(readFileSync(plan, "utf8"), unit.unit, followUp.place, (heading) => followUpUnitText({ ...followUp, unit: unit.unit, heading })));
      Object.assign(next, { followUp: followUp.name, carried: followUp.findings });
      units[followUp.name] = { of: origin };
    } catch {
      // no unit heading to put it after, or the plan check refused the unit (its name is taken): the note on the unit
      // names what it carries
    }
  }
  write(root, { ...units, [origin]: next });
}

// A published unit whose pull request merged or closed is done as a pull request (Progress rules 0 and 3): no step takes its
// tasks left there, so they go to its follow-up, built on the unit's own declared base, or to the follow-up the plan already
// holds. stateOf(pr): the pull request's state from gh, asked only of a published unit with a task left.
export function closedUnitsFollowedUp(text, stateOf) {
  const { units } = parsePlan(text);
  return units.filter((unit) => unit.pr && pendingTasks(unit).length > 0 && ["MERGED", "CLOSED"].includes(stateOf(unit.pr))).reduce((now, unit) => {
    const [name, { text: rest, tasks }] = [followUpName(unit.unit), takeTasksOut(now, pendingTasks(unit).map(({ title }) => title))];
    return units.some((each) => each.unit === name) ? insertTaskInUnit(rest, name, tasks) : insertUnit(rest, unit.unit, "after", (heading) => followUpUnitText({ name, heading, dependsOn: unit.dependsOn, tasks }));
  }, text);
}
