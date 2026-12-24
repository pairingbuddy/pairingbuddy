// The rework ledger (ARCHITECTURE.md, Rework limits): run/rework-ledger.json, { units: { <unit>: { entries, followUp?,
// carried? } | { of: <unit> } } }. One entry per task end of a unit, { task, kind: build | rework | follow-up, agents,
// findings, sent }, each finding a fingerprint (shared-node/rework-limits.mjs findingPrint). A follow-up unit holds only
// { of }: its task ends add to the unit it follows, under the same limits, so a follow-up never resets them. Like the
// drafts it is the project's, so no run's or unit's end removes it (unit-files.mjs PROJECT_FILES).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "./plan-boxes.mjs";
import { planFileOf } from "./plan-store.mjs";
import { insertUnit } from "./plan-text.mjs";
import { followUpUnitText } from "./rework-limits.mjs";

export const REWORK_LEDGER_FILE = "rework-ledger.json";
const pathOf = (root) => join(root, ".pairingbuddy", "run", REWORK_LEDGER_FILE);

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
      replaceFile(plan, insertUnit(readFileSync(plan, "utf8"), unit.unit, followUp.place, (heading) => followUpUnitText({ ...followUp, unit: unit.unit, heading })));
      Object.assign(next, { followUp: followUp.name, carried: followUp.findings });
      units[followUp.name] = { of: origin };
    } catch {
      // no unit heading to put it after: the note on the unit names what it carries
    }
  }
  write(root, { ...units, [origin]: next });
}
