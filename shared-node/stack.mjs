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
  return findUnit(units, unit.dependsOn);
}

// The units a unit depends on, nearest first, following each Depends on to the end of the chain.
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

// ---------- a dependency the plan did not write ----------

// The ways a task's words name a file: its path, its file name, or its stem when only that file has it (the stem joins
// words with - or _, as code-safety-net does). A file named for its folder's role (skills/x/SKILL.md, src/x/index.js) is
// named by its folder. A plain stem (index, main) names nothing.
const ROLE_STEM = /^(?:skill|index|readme|main|mod|init|__init__)$/i;
function fileNames(path) {
  const parts = String(path).split("/");
  const base = parts.at(-1);
  const stem = base.replace(/\.[^.]+$/, "");
  const named = ROLE_STEM.test(stem) && parts.length > 1 ? parts.at(-2) : stem;
  return [path, base, ...(/[-_]/.test(named) ? [named] : [])];
}
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const says = (text, name) => new RegExp(`(?<![\\w./-])${escaped(name)}(?![\\w-])`, "i").test(text);
const namesFile = (text, path) => fileNames(path).some((name) => says(text, name));
const unitText = (unit) => (unit?.tasks ?? []).map(({ title, body }) => `${title}\n${body ?? ""}`).join("\n");

// The earlier unit this one needs though the plan gives it no Depends on line: the nearest earlier unit whose branch alone
// has a file this unit's tasks name (branchFiles: each built unit's files its branch added that the base has not), with
// those files. The unit stacks on it as on a Depends on line, so its work never runs without what it builds on. Null when
// the unit has its own Depends on line (the plan's graph decides first) or names nothing another branch made. Pure.
export function inferredDependency({ units, unit, branchFiles = {} }) {
  const at = units.findIndex((candidate) => candidate.unit === unit);
  if (at === -1 || units[at].dependsOn) return null;
  const text = unitText(units[at]);
  for (const earlier of units.slice(0, at).reverse()) {
    const files = (branchFiles[earlier.unit] ?? []).filter((path) => namesFile(text, path));
    if (files.length > 0) return { unit: earlier.unit, files };
  }
  return null;
}

// The decision pb kept when it stacked a unit on the unit its tasks need (inferredDependency), for the end review, or null
// when it stacked on nothing it inferred.
export function inferredStackDoubt(inferred, stackOn) {
  if (!inferred || stackOn?.unit !== inferred.unit) return null;
  const files = inferred.files.slice(0, 3).join(", ");
  return {
    step: "opening the unit",
    ambiguity: `The plan gives this unit no Depends on line, but its tasks name ${files}, which only ${inferred.unit}'s branch has, so pb stacked it on ${inferred.unit}. Is that the order?`,
    autoAnswer: `Stacked on ${inferred.unit}: this unit's work needs it`,
  };
}

// Whether a doubt's words name a unit: by its name, or by a file only its branch has.
const namesUnit = (text, { unit, files = [] }) => says(text, unit) || files.some((path) => namesFile(text, path));

// What picking "Restack on <unit>" asks pb to do (questions.mjs answerAct): move the open unit onto that unit's branch
// (pb unit rebase --onto), carried out when the answer is settled between tasks.
export const restackAct = (unit) => ({ answer: `Restack on ${unit}`, does: "restack", onto: unit });

// pb's answer to a doubt about another unit's work, read from the plan's graph and the branches the unit opened with
// (unit.stackedOn and unit.under: the units under it; unit.otherUnits: every other unit, built or not, with the files only
// its branch has), as { answer, under, act? }, or null when the doubt names no other unit. Work under the unit is there, so
// pb goes on (under: true). Work built on another unit's own branch is moved under this one: the answer restacks the unit
// onto that branch (act: restackAct), so nothing is built twice. Work not built yet is not there: pb never does the part
// that needs it, so nothing breaks, and the draft names that part for the human's end review. Pure.
export function dependencyAnswer(ambiguity, unit) {
  const text = String(ambiguity ?? "");
  if (text.trim() === "" || unit === null || typeof unit !== "object") return null;
  const listed = Array.isArray(unit.under) ? unit.under : [];
  const stacked = typeof unit.stackedOn?.unit === "string" && !listed.some(({ unit: name }) => name === unit.stackedOn.unit) ? [{ unit: unit.stackedOn.unit }] : [];
  const elsewhere = (Array.isArray(unit.otherUnits) ? unit.otherUnits : []).find((entry) => namesUnit(text, entry));
  if (elsewhere?.built === true) {
    const act = restackAct(elsewhere.unit);
    return { answer: `${act.answer}: its work is not on this branch (built on its own branch), so pb moves this unit onto that branch before the next task and builds on it`, under: false, act };
  }
  if (elsewhere !== undefined) {
    return { answer: `${elsewhere.unit}'s work is not on this branch (not built yet): do only what stands without it, leave the part that needs it undone and name it in the draft`, under: false };
  }
  const below = [...listed, ...stacked].find((entry) => namesUnit(text, entry));
  return below === undefined ? null : { answer: `Go on: ${below.unit}'s work is under this unit (it is stacked on its branch)`, under: true };
}
