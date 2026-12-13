// The step after a publish: the publish closed its unit, so no run and no unit are open, and pb's next step for the session
// that published is the plan's next unit, as pb plan next names it. Node built-ins, the kept runs and the pure plan rules.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { blockedUnitNames, parkedUnitNames } from "./parked.mjs";
import { parsePlan, planStep } from "./plan.mjs";
import { NEXT_UNIT_LEAD } from "./stall.mjs";
import { KEPT_RUNS } from "./unit-files.mjs";
import { pbCommand } from "./verbs.mjs";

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

// The plan this session's last publish came from: the newest kept run is a publish that opened a pull request and that this
// session ran, and a kept code run of the same unit names the plan. Null otherwise, so a session that did not publish,
// or published a unit with no plan, is never sent into a plan.
function publishedPlan(root, sessionId) {
  const [last, ...earlier] = keptRuns(root);
  if (last?.ledger.kind !== "publish" || typeof last.kept.prUrl !== "string" || last.ledger.owner?.sessionId !== sessionId) return null;
  return earlier.filter(({ kept }) => kept.unit === last.kept.unit).map(({ ledger }) => ledger.plan?.path).find(inRepo) ?? null;
}

// The plan's step for the unit open as `openUnit`: { next, stop } from planStep, or null when the plan does not read or has
// format problems.
function planStepFor(root, plan, openUnit) {
  let text;
  try {
    text = readFileSync(join(root, plan), "utf8");
  } catch {
    return null;
  }
  const { units, problems } = parsePlan(text);
  return problems.length > 0 ? null : planStep(units, { plan, openUnit, parked: parkedUnitNames(root), blocked: blockedUnitNames(root) });
}

// The open unit's tasks in its plan, as { title, checked }; [] with no plan inside the repo, or one that does not read.
export function unitPlanTasks(root, unitFile) {
  if (!inRepo(unitFile?.plan)) return [];
  try {
    const { units } = parsePlan(readFileSync(join(root, unitFile.plan), "utf8"));
    return (units.find(({ unit }) => unit === unitFile.unit)?.tasks ?? []).map(({ title, checked }) => ({ title, checked }));
  } catch {
    return [];
  }
}

// The plan's step for an open unit, or null when the unit names no plan inside the repo or the plan does not read.
export const unitPlanStep = (root, unitFile) => (inRepo(unitFile?.plan) ? planStepFor(root, unitFile.plan, unitFile) : null);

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

// What the session that published does next: open the plan's next task, as pb plan next names it. Null when no run or unit
// should open: a run or unit is open, this session did not publish, the plan reads with problems, or it stops (a [HUMAN]
// task, a unit to publish or accept, or the plan is done), since those are the human's or already told elsewhere.
export function nextUnitAction(root, sessionId) {
  const runDir = join(root, ".pairingbuddy", "run");
  if (existsSync(join(runDir, "task", "ledger.json")) || existsSync(join(runDir, "unit.json"))) return null;
  const plan = publishedPlan(root, sessionId);
  if (plan === null) return null;
  const next = planStepFor(root, plan, null)?.next;
  if (next == null) return null;
  return `${NEXT_UNIT_LEAD} Run ${pbCommand(`plan next ${plan}`)}, then open the run for its next task, "${next.title}", as it says, and go on with the plan.`;
}
