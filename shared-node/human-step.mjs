// When a unit's human step may be asked: the one rule every path that asks the human for a [HUMAN] task, or for a step
// that promotes the work, reads (the parked units' asks in /pb-questions, pb status --action and the band, pb plan next,
// and the plan base's landing). Live, 2026-12-26: /pb-questions asked for the last unit's release branch step
// while six earlier units were still parked, since the plan had no Depends on lines and the rule followed only those;
// doing it then would have promoted unfinished work to main. Until the units before it are done the step waits quietly,
// and the work goes on with other units. Pure, with no node: imports, so the mod can load it.
//
// The units before a human step, those not done (a task left in the plan, or parked, so not merged):
//   - a unit that promotes, merges to main or releases (promotesToMain): every other unit of the plan, whatever the plan
//     declares, since nothing reaches main before feature parity;
//   - else, in a plan with Depends on lines: the unit's own Depends on chain;
//   - else: every earlier unit in the plan order.
import { reachesMain } from "./plan-checks.mjs";
import { dependencyChainOf } from "./stack.mjs";

const pendingTasks = (planUnit) => (planUnit?.tasks ?? []).filter(({ checked, skipped }) => !checked && !skipped);
const unfinished = (planUnit, parked) => pendingTasks(planUnit).length > 0 || parked.includes(planUnit.unit);

// A release: cutting, tagging or publishing one, or its branch; release notes are no release.
const RELEASE = /\b(?:release(?:s|d)?|releasing)\b(?!\s+notes?\b)/i;

// Whether the unit's step reaches main or releases: its name, or a task still to do in it, merges, lands or promotes
// into a main branch (plan-checks.mjs reachesMain), or releases.
export function promotesToMain(planUnit, { mainBranches } = {}) {
  const texts = [planUnit?.unit, ...pendingTasks(planUnit).flatMap(({ title, body }) => [title, body])].filter((text) => typeof text === "string");
  return texts.some((text) => reachesMain(text, mainBranches) || RELEASE.test(text));
}

// The names of the units the step of the unit named waits for, in plan order; empty when it may be asked now (or the plan
// does not read). parked: the names of the units parked now.
export function unitsBeforeHumanStep(units, name, { parked = [], mainBranches } = {}) {
  if (!Array.isArray(units)) return [];
  const at = units.findIndex(({ unit }) => unit === name);
  if (at === -1) return [];
  const others = units.filter((_, index) => index !== at);
  const before = promotesToMain(units[at], { mainBranches }) ? others : units.some(({ dependsOn }) => dependsOn) ? orderedChain(units, name) : units.slice(0, at);
  return before.filter((planUnit) => unfinished(planUnit, parked)).map(({ unit }) => unit);
}

// The unit's Depends on chain in plan order.
function orderedChain(units, name) {
  const chain = new Set(dependencyChainOf(units, name).map(({ unit }) => unit));
  return units.filter(({ unit }) => chain.has(unit));
}

// Every unit not done yet: what a step that promotes the whole plan (the plan base's landing) waits for.
export const unitsBeforePromotion = (units, { parked = [] } = {}) => (Array.isArray(units) ? units.filter((planUnit) => unfinished(planUnit, parked)).map(({ unit }) => unit) : []);

// A unit's id as the human reads it: what comes before its name's first ":" ("T12c1" of "T12c1: Guardian — …"), else the name.
const unitId = (name) => /^([^:]{1,24}):\s/.exec(String(name))?.[1].trim() ?? String(name);

// The short reason a step waits: "waits for T12c1 and 5 more before its human step".
export function humanStepWaitWords(names) {
  const [first, ...rest] = names;
  return `waits for ${unitId(first)}${rest.length > 0 ? ` and ${rest.length} more` : ""} before its human step`;
}
