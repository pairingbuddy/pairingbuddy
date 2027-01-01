// The pure D18 stacking rule: given a unit, its dependency and the PR lines, it decides where the unit branches from.
// It does no I/O.
const NEXT_UNIT_GATE = "G:next-unit";
const STACK_DEPTH_REASON = "stack-depth";
const KNOWN_PR_STATES = new Set(["OPEN", "MERGED", "CLOSED"]);

export class StackRefused extends Error {}

// A dependency whose PR was closed without merging: its code is in no base and no open branch, so a human decides. The one
// reading of it, at unit open and at the unit's status (unit-status.mjs). Null for any other state.
export const closedParentReason = (name, state) => (state === "CLOSED" ? `${name}: its PR was closed without merging, so its code is in no base and no open branch` : null);

function refuseClosed(dependency) {
  throw new StackRefused(`${closedParentReason(dependency.unit, "CLOSED")}; a human decides`);
}

// A PR state gh did not give is pb's own read to make again, never the human's decision.
function refuseUnknownState(dependency) {
  throw new StackRefused(`${dependency.unit}: its PR state is unknown, so where to stack is unclear: pb reads it again on the next try`);
}

function findUnit(units, name) {
  return units.find((candidate) => candidate.unit === name);
}

function dependencyOf(units, unit) {
  return findUnit(units, unit?.dependsOn);
}

// The units a unit depends on, nearest first, following each Depends on to the end of the chain; none for a unit the plan lacks.
export function dependencyChainOf(units, unitName) {
  const chain = [];
  for (let dependency = findUnit(units, unitName); (dependency = dependencyOf(units, dependency)); ) {
    chain.push(dependency);
  }
  return chain;
}

function prOf(prs, dependency) {
  return prs?.[dependency?.pr];
}

// The dependency to stack on: when its PR is OPEN, or when it is parked waiting for its approval (no PR yet: its local
// branch is the base). No dependency, no PR line or MERGED means base (null).
function openDependency(units, current, prs, parked) {
  const dependency = dependencyOf(units, current);
  if (dependency && parked?.[dependency.unit]) return dependency;
  const state = prOf(prs, dependency)?.state;
  if (dependency?.pr && !KNOWN_PR_STATES.has(state)) refuseUnknownState(dependency);
  if (state === "CLOSED") refuseClosed(dependency);
  return state === "OPEN" ? dependency : null;
}

function depthOf(units, prs, parked, current) {
  const dependency = openDependency(units, current, prs, parked);
  return dependency ? 1 + depthOf(units, prs, parked, dependency) : 0;
}

// A chain with a parked link is past the cap only as a heads-up: its parent is not on the host yet, and waiting for it
// would stop the run. A cap of 0 turns stacking off whatever the chain holds.
const holdsParked = (units, prs, parked, current) => {
  for (let dependency = openDependency(units, current, prs, parked); dependency; dependency = openDependency(units, dependency, prs, parked)) {
    if (parked?.[dependency.unit]) return true;
  }
  return false;
};

export function stackFor({ units, unit, prs, parked = {}, stackDepth }) {
  const current = findUnit(units, unit);
  const dependency = openDependency(units, current, prs, parked);
  if (!dependency) return { base: true };
  const depth = 1 + depthOf(units, prs, parked, dependency);
  const local = parked[dependency.unit];
  // A parked dependency that is not green is stacked on at its last green commit (at), never at its red tip.
  const stackOn = local ? { unit: dependency.unit, branch: local.branch, local: true, depth, ...(local.at ? { at: local.at } : {}) } : { unit: dependency.unit, pr: dependency.pr, branch: prOf(prs, dependency).headRefName, depth };
  if (depth > stackDepth) {
    if (stackDepth > 0 && holdsParked(units, prs, parked, current)) return { stackOn, overCap: { depth, cap: stackDepth } };
    return { stop: { gate: NEXT_UNIT_GATE, reason: STACK_DEPTH_REASON, unit, depth, cap: stackDepth } };
  }
  return { stackOn };
}

// Principle 4: a unit that could not get fully green blocks nothing. A unit stacked on it at its last green commit (stackOn.at)
// carries this doubt, decided by pb, so the end review says what the unit was built without. Null for any other stack.
export const partParentDoubt = (stackOn) =>
  typeof stackOn?.at === "string"
    ? { step: "opening the unit", ambiguity: `${stackOn.unit} did not get fully green, so this unit was built on its last green commit ${stackOn.at.slice(0, 12)}, without its open part. Does this unit need that part?`, options: ["Go on: the unit stands without it", "Rework this unit once that part is green"] }
    : null;

// What picking "Restack on <unit>" asks pb to do (questions.mjs answerAct): move the open unit onto that unit's branch
// (pb unit rebase --onto), carried out when the answer is settled between tasks.
export const restackAct = (unit) => ({ answer: `Restack on ${unit}`, does: "restack", onto: unit });
