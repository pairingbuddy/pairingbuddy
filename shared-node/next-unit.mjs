// The step after a publish: the publish closed its unit, so no run and no unit are open, and pb's next step for the session
// that published is the plan's next unit, as pb plan next names it. Node built-ins, the kept runs and the pure plan rules.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { planFileOf } from "./plan-store.mjs";
import { remoteOf } from "./git-files.mjs";
import { baseBranch, defaultBranchOf, readGitConfig } from "./gitconf.mjs";
import { parkedEntries, parkedUnitNames } from "./parked.mjs";
import { handDoneTitles, parsePlan, planStep, stepPastHuman } from "./plan.mjs";
import { boxesUnder, planTextNow } from "./plan-boxes.mjs";
import { dependencyChainOf } from "./stack.mjs";
import { KEPT_RUNS } from "./unit-files.mjs";
import { pbCommand } from "./verbs.mjs";

// The words the action after a publish opens with.
const NEXT_UNIT_LEAD = "The unit is published and the plan has tasks left: open the next unit.";

const jsonOf = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

// A plan path a kept ledger names counts only inside the repo: relative, with no ".." part.
const inRepo = (path) => typeof path === "string" && path !== "" && !path.startsWith("/") && !path.split(/[\\/]/).includes("..");

const endedAt = ({ kept }) => {
  const at = Date.parse(kept.endedAt);
  return Number.isFinite(at) ? at : -Infinity;
};

// The kept runs, newest first, each with its kept.json and ledger.
function keptRuns(root) {
  const runsDir = join(root, ".pairingbuddy", ...KEPT_RUNS);
  if (!existsSync(runsDir)) return [];
  return readdirSync(runsDir)
    .map((runId) => ({ kept: jsonOf(join(runsDir, runId, "kept.json")), ledger: jsonOf(join(runsDir, runId, "ledger.json")) }))
    .filter(({ kept, ledger }) => kept !== null && ledger !== null)
    .sort((a, b) => endedAt(b) - endedAt(a));
}

// The plan this session's last publish came from: the newest kept run is a publish this session ran (one that opened a pull
// request, or one the human answered keep local), and a kept code run of the same unit names the plan. Null otherwise, so a
// session that did not publish, or published a unit with no plan, is never sent into a plan.
function publishedPlan(root, sessionId) {
  const [last, ...earlier] = keptRuns(root);
  if (last?.ledger.kind !== "publish" || last.ledger.owner?.sessionId !== sessionId) return null;
  return earlier.filter(({ kept }) => kept.unit === last.kept.unit).map(({ ledger }) => ledger.plan?.path).find(inRepo) ?? null;
}

// The plan's step for the unit open as `openUnit`: { next, stop } from planStep, or null when the plan does not read or has
// format problems.
export function planStepFor(root, plan, openUnit) {
  let text;
  try {
    text = readFileSync(planFileOf(root, plan), "utf8");
  } catch {
    return null;
  }
  const { units, problems } = parsePlan(text);
  if (problems.length > 0) return { problems };
  const context = { plan, openUnit, parked: parkedUnitNames(root) };
  const stepped = planStep(units, context);
  // Past any number of units whose next task is a human's, to the next unit that depends on none of them.
  return stepped.next ? stepped : { ...stepped, next: stepPastHuman(units, context, stepped.stop) ?? stepped.next };
}

// The open unit's tasks in its plan, as parsePlan gives them (plan.mjs taskDone and handDoneTitles read them): the one
// reader of the unit's plan tasks. Throws when the plan cannot be read; [] with no plan inside the repo.
export function readUnitPlanTasks(root, unitFile) {
  if (!inRepo(unitFile?.plan) || typeof unitFile.unit !== "string" || unitFile.unit === "") return [];
  return parsePlan(planTextNow(root, planFileOf(root, unitFile.plan))).units.find(({ unit }) => unit === unitFile.unit)?.tasks ?? [];
}

// The labels of the plan boxes under the unit's heading, and planUnticked, the unticked ones (pb task end ticks an agent
// box, a person ticks a human one). Both are null with no plan, no heading to go by, or no such heading;
// planProblem says when the plan cannot be read. planHandDone names the tasks the human recorded with pb human task done.
export function unitPlanFacts(root, unit) {
  if (typeof unit.plan !== "string" || unit.plan === "" || typeof unit.unit !== "string" || unit.unit === "") return { planBoxes: null, planUnticked: null, planProblem: null };
  try {
    const tasks = readUnitPlanTasks(root, unit);
    // A task the human skipped or pb set aside, and a merge task pb ran itself (pb unit merge), needs no record and no tick.
    const skipped = new Set(tasks.filter((task) => task.skipped === true || (task.mergedByPb === true && task.checked === true)).map(({ title }) => title));
    const boxes = boxesUnder(planTextNow(root, planFileOf(root, unit.plan)), unit.unit)?.filter(({ label }) => !skipped.has(label));
    return { planBoxes: boxes?.map(({ label }) => label) ?? null, planUnticked: boxes?.filter(({ ticked }) => !ticked).map(({ label }) => label) ?? null, planHandDone: handDoneTitles(tasks), planProblem: null };
  } catch (e) {
    return { planBoxes: null, planUnticked: null, planProblem: `the plan ${unit.plan} cannot be read: ${e.code ?? e.message}` };
  }
}

// The unit with its base read now, as every reader of run/unit.json gets it (ARCHITECTURE.md, Progress rules 1 and 2): a
// stacked unit's base is the unit its plan's Depends on line names, never a branch or a unit it recorded, so it is that
// unit's branch now, parked (its local branch) or published (the branch its PR: line names), else the next unit down its
// Depends on chain with one, else the plan base when none has one (dropped). A base that is no longer that branch moved:
// pb unit status takes the new one in from where the unit left the old (baseSha).
export function withDeclaredBase(root, unit) {
  if (typeof unit?.stackedOn?.unit !== "string" || unit.fixOf || !inRepo(unit.plan)) return unit;
  try {
    const { units } = parsePlan(planTextNow(root, planFileOf(root, unit.plan)));
    const { dependsOn: declared } = units.find((candidate) => candidate.unit === unit.unit) ?? { dependsOn: unit.stackedOn.unit };
    for (const name of [declared, ...dependencyChainOf(units, declared).map((below) => below.unit)].filter(Boolean)) {
      const parked = parkedEntries(root).find((entry) => entry.unit === name && typeof entry.branch === "string");
      const planned = units.find((candidate) => candidate.unit === name);
      const stackedOn = parked ? { unit: name, branch: parked.branch, local: true } : planned?.branch ? { unit: name, pr: planned.pr, branch: planned.branch } : null;
      if (stackedOn !== null) return stackedOn.branch === unit.base ? unit : { ...unit, base: stackedOn.branch, stackedOn };
      if (planned?.pr !== null) return unit;
    }
    const { stackedOn: _none, ...unstacked } = unit;
    const trunk = unit.planBase ?? baseBranch(readGitConfig(root), defaultBranchOf(root, remoteOf(root)));
    return typeof trunk === "string" ? { ...unstacked, base: trunk } : unit;
  } catch {
    return unit;
  }
}

// The same, [] when the plan does not read.
export function unitPlanTasks(root, unitFile) {
  try {
    return readUnitPlanTasks(root, unitFile);
  } catch {
    return [];
  }
}

// The plan's step for an open unit, or null when the unit names no plan inside the repo or the plan does not read.
export const unitPlanStep = (root, unitFile) => {
  const step = inRepo(unitFile?.plan) ? planStepFor(root, unitFile.plan, unitFile) : null;
  return step?.problems ? null : step;
};

// Whether the open unit's plan stops before its next task (a [HUMAN] task, a unit to publish or accept, the plan done):
// a stop pb owns, which the session reports rather than goes on from. False with no plan, or one that does not read.
export function unitPlanStops(root, unitFile) {
  const step = unitPlanStep(root, unitFile);
  return step !== null && step.next == null;
}

// Whether an open unit with a finished task is ready to publish: its plan says it is done but not published, or it has no
// plan to say otherwise. A [HUMAN] task or another task still to do in it means it is not.
export function unitReadyToPublish(root, unitFile) {
  const step = unitPlanStep(root, unitFile);
  return step === null || step.stop?.reason === "unpublished";
}

// What the session that published does next, open the plan's next task as pb plan next names it, with whether only the
// human moves it on: { action, holds }, or null when no run or unit should open (a run or unit is open, or this session did
// not publish). A plan that reads with problems holds.
export function nextUnitStep(root, sessionId) {
  const runDir = join(root, ".pairingbuddy", "run");
  if (existsSync(join(runDir, "task", "ledger.json")) || existsSync(join(runDir, "unit.json"))) return null;
  const plan = publishedPlan(root, sessionId);
  if (plan === null) return null;
  const step = planStepFor(root, plan, null);
  // A plan that reads with problems is no reason for silence: pb plan next names them, and the session reports them.
  if (step?.problems) return { holds: true, action: `Nothing can go on without the human: the plan ${plan} reads with problems, so pb cannot tell its next task: ${step.problems.slice(0, 3).join("; ")}. Nothing was pushed. Run ${pbCommand(`plan next ${plan}`)} to see them all, tell the human in plain words, and end the turn.` };
  const next = step?.next;
  if (next == null) return null;
  return { holds: false, action: `${NEXT_UNIT_LEAD} Run ${pbCommand(`plan next ${plan}`)}, then open the run for its next task, "${next.title}", as it says, and go on with the plan.` };
}
