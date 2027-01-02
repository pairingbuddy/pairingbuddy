// What pb status --action and the stop hook say about parked units: park the open unit while it waits on the human and
// other work can go on, take a parked unit up at a task boundary, open the plan's next unit past the parked ones, or wait
// on the human when nothing else can go on. It reads the run, the parked store, the plan and git; it writes nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { planFileOf } from "./plan-store.mjs";

import { PUBLISH_GATE, isPublishApproved, publishApproval } from "./gates.mjs";
import { isPublishRun } from "./ledger.mjs";
import { parkingStep } from "./parking.mjs";
import { entryFacts, parkedEntries, stepEnded } from "./parked.mjs";
import { parkedPaths } from "./parked-paths.mjs";
import { autoNow } from "./session-mode.mjs";
import { ROUTES, firstPendingTask, settlesItself } from "./parked-view.mjs";
import { promotesToMain } from "./human-step.mjs";
import { humanWaitIn } from "./leak-check.mjs";
import { skippedPlanOf, skippedPlanUnits } from "./route-skip.mjs";
import { parsePlan, planStep, stepPastHuman } from "./plan.mjs";
import { unitOfBranch } from "./plan-text.mjs";
import { dependencyChainOf } from "./stack.mjs";
import { isStageActive } from "./stages.mjs";
import { unitPlanTasks, unitReadyToPublish } from "./next-unit.mjs";
import { baseTakeInMoves, conflictsPastTasks, suiteMendsSpent, tasksForConflicts } from "./unit-end.mjs";
import { pbCommand, planStopMessage } from "./verbs.mjs";

const jsonOr = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
};

// A plan path counts only inside the repo: relative, with no ".." part.
const inRepo = (path) => typeof path === "string" && path !== "" && !path.startsWith("/") && !path.split(/[\\/]/).includes("..");

// The plan's units, or null with the problems that keep it from reading (none when there is no plan to read).
function planRead(root, plan) {
  if (!inRepo(plan)) return { units: null, problems: [] };
  try {
    const { units, problems } = parsePlan(readFileSync(planFileOf(root, plan), "utf8"));
    return problems.length > 0 ? { units: null, problems } : { units, problems: [] };
  } catch (e) {
    return { units: null, problems: [`it does not read: ${e.message}`] };
  }
}

// The reason pb gives when it retires an orphaned unit itself.
export const ORPHAN_WHY = "its unit is no longer in the plan";

// A parked unit is orphaned when its own plan reads and no longer holds its unit: no heading of that name, and no PR line
// naming its branch (a renamed heading pb can tell is the same unit). A plan that is missing or reads with problems, or a
// unit with no plan of its own, tells nothing: it is not orphaned.
export function isOrphaned(root, entry) {
  if (!inRepo(entry?.plan) || typeof entry.unit !== "string") return false;
  let text;
  try {
    text = readFileSync(planFileOf(root, entry.plan), "utf8");
  } catch {
    return false;
  }
  const { units, problems } = parsePlan(text);
  if (problems.length > 0 || units.some(({ unit }) => unit === entry.unit)) return false;
  return unitOfBranch(text, entry.branch) === null;
}

// Why the open unit waits on the human, in plain words, and what it would be parked as; { busy } while a task runs in it,
// and { kind: "aside" } at a task boundary, where it waits on nobody.
function waitOf(ledger, unitFile, units, forced = null) {
  // Under auto, a hold the parking rule does not see on its own (a refusal, a crash past its reruns, a loop) is a wait too.
  if (forced !== null) return forced;
  const next = firstPendingTask(units, unitFile?.unit);
  const humanTask = next?.human === true ? { kind: "human-task", why: `its next task, "${next.title}", is a human task` } : null;
  if (ledger === null) return humanTask ?? { kind: "aside" };
  if (isStageActive(ledger) && ledger.stop === null && ledger.needsHuman === null) return { busy: true };
  if (isPublishRun(ledger) && humanTask !== null && !isStageActive(ledger)) return humanTask;
  if (ledger.needsHuman?.gate === PUBLISH_GATE && isPublishRun(ledger)) return { kind: "publish", why: "its pull request waits for the human's approval" };
  if (ledger.needsHuman !== null) return { kind: "decision", why: `it waits for the human at ${ledger.needsHuman.gate}` };
  if (ledger.stop !== null) return { kind: "decision", why: `its run stopped: ${ledger.stop.why ?? ledger.stop.reason}` };
  if (!isPublishRun(ledger)) return { busy: true };
  const approval = publishApproval(ledger);
  return { kind: "aside", approved: approval === "human" || approval === "keep-local" || isPublishApproved(ledger) };
}

// The parking rule's inputs, read from the root: the open unit, the parked entries and the plan's next task past them.
// auto: pb's verdict for the session now, from a caller that knows it (a hook reads the session's permission mode); read
// once here when not given (session-mode.mjs autoNow: the open run's ledger, else the session's record).
export function parkingFacts(root, ledger, forced = null, { auto: given } = {}) {
  // An orphaned unit (isOrphaned) takes no route and holds nothing: only pb unit drop moves it, out of the queue.
  const all = parkedEntries(root);
  // One the session skipped the drop of (the step it judged wrong) stays parked while that step's inputs stand.
  const orphans = all.filter((entry) => !stepEnded(entry, "drop") && isOrphaned(root, entry)).map(({ id, unit }) => ({ id, unit }));
  const entries = all.filter((entry) => !orphans.some(({ id }) => id === entry.id));
  const facts = parkingFactsOf(root, ledger, forced, given, entries, all);
  return facts === null ? null : { ...facts, orphans, auto: facts.auto ?? (orphans.length === 0 ? false : (given ?? autoNow(root, ledger))) };
}

// With no run open (ledger null), whether the open unit has a finished task its plan says is ready to publish: the state
// pb status --action answers by opening the publish run.
const awaitsPublishRun = (root, ledger, unitFile) => ledger === null && unitFile?.tasks?.length > 0 && unitReadyToPublish(root, unitFile);

function parkingFactsOf(root, ledger, forced, given, entries, all) {
  const unitFile = jsonOr(join(root, ".pairingbuddy", "run", "unit.json"), null);
  const skipped = skippedPlanUnits(root);
  if (all.length === 0 && unitFile === null && skipped.length === 0) return null;
  const plan = unitFile?.plan ?? (entries.at(-1) ?? all.at(-1))?.plan ?? skippedPlanOf(root);
  const { units, problems: planProblems } = planRead(root, plan);
  const waitedAsIs = unitFile === null && ledger === null ? null : waitOf(ledger, unitFile, units, unitFile === null ? null : forced);
  // A publish run with its base to take in, or that base's conflicts to resolve, waits on nobody: pb's own step comes first.
  const waited = waitedAsIs?.kind === "publish" && baseTakeInMoves(root) ? { busy: true } : waitedAsIs;
  // Conflicts a base merge left marked, still there after the tasks that tried them, are the human's decision.
  const unresolved = waited !== null && waited.busy !== true && unitFile !== null && conflictsPastTasks(root, unitFile, tasksForConflicts(root, unitFile)).length > 0;
  // So is a full suite still red at HEAD after the cap of Mend tasks.
  const redPastMends = !unresolved && waited !== null && waited.busy !== true && unitFile !== null && suiteMendsSpent(root, unitFile, ledger?.tests?.full);
  const wait = unresolved ? { kind: "decision", why: "its base merge left conflicts marked that the tasks which tried could not resolve" } : redPastMends ? { kind: "decision", why: "its full suite still fails at HEAD after its Mend tasks made no progress" } : waited;
  const auto = entries.length === 0 ? false : (given ?? autoNow(root, ledger));
  // Under auto an open publish run nothing waits on is pb's to send out as a draft: G:publish passes under the auto policy,
  // or asks with its reason and the unit is parked on it once. It goes out first, never set aside for the next parked
  // unit's switch (live, 2026-12-25: each unit taken up to publish was set aside at once for the next, in a circle).
  // So is a unit whose task is done with no run open (a task end has just removed it): its publish run opens next.
  const ownDraft = auto && wait?.kind === "aside" && (isPublishRun(ledger) || awaitsPublishRun(root, ledger, unitFile));
  // Under auto a stuck open unit with green work settles once set aside, so it is set aside even with nothing else to go
  // on to (progress rule 4): the entry it parks as, held, with the refusal it would keep, read by the one settle rule
  // (parked-view.mjs settlesItself).
  const settles = wait?.kind === "decision" && wait.why !== undefined && ledger !== null && unitFile !== null && (given ?? autoNow(root, ledger))
    && settlesItself({ kind: "decision", unit: unitFile.unit, held: true }, ledger, { auto: true, unit: unitFile, refusal: humanWaitIn(join(root, ".pairingbuddy", "run")) ?? null, ...(unitFile.stackedOn?.local === true ? { waitsOn: unitFile.stackedOn.unit } : {}), promotes: promotesToMain(units?.find(({ unit }) => unit === unitFile.unit)) });
  const active = wait === null ? null : { unit: unitFile?.unit ?? null, kind: wait.kind, busy: wait.busy === true, waiting: wait.why !== undefined, why: wait.why, approved: wait.approved === true || ownDraft, settles };
  const facts = entries.map((entry) => ({ ...entryFacts(root, entry, units, { auto }), why: parkedPaths(entry.why, entry.id) }));
  const parkedNames = [...facts.map(({ unit }) => unit), ...(active?.waiting && active.unit ? [active.unit] : []), ...skipped];
  const context = { plan, openUnit: active?.waiting ? null : unitFile, parked: parkedNames };
  // No parked unit blocks the plan (principle 4, shared-node/parking.mjs): the next task past the parked units starts.
  const past = units === null ? {} : nextPastParked(units, context);
  return { active, entries: facts, planNext: past.next ?? null, planStop: past.stop ?? null, plan, planProblems, skipped, ...(entries.length === 0 ? {} : { auto }) };
}

// { next, stop }: the plan's next task past the parked units (a [HUMAN] task that blocks nothing stepped past), and its stop.
function nextPastParked(units, context) {
  const stepped = planStep(units, context);
  const next = (stepped.next ? null : stepPastHuman(units, context, stepped.stop)) ?? stepped.next;
  return { ...stepped, next: next && { unit: next.unit, title: next.title, chain: dependencyChainOf(units, next.unit).map(({ unit }) => unit) } };
}

const unitsWord = (n) => (n === 1 ? "1 unit" : `${n} units`);

// The action for the parked units, with whether only the human moves the run on from it; null when the normal next action
// stands. ledger is the open run's (null with none).
// forced: under auto, the wait a hold stands for when the rule would not see it on its own ({ kind, why }), else null.
export function parkingAction(root, ledger, forced = null, options = {}) {
  const facts = parkingFacts(root, ledger, forced, options);
  if (facts === null) return null;
  const { active, entries, planNext, orphans, auto } = facts;
  // Under auto pb retires an orphaned unit itself, at any point no task runs: it touches no branch and no tree.
  if (orphans.length > 0 && auto && !active?.busy) {
    const [orphan] = orphans;
    return { do: "drop", holds: false, action: `Parked unit "${orphan.unit}" names a unit its plan no longer has, so no route takes it up again. Run ${pbCommand(`unit drop ${orphan.id} '${ORPHAN_WHY}'`)}: pb retires it, keeping its branch and its commits as they are, with nothing deleted or pushed, and records why; then run ${pbCommand("status --action")} and go on.` };
  }
  // Plan units the session skipped, with nothing else left, are the human's: pb says so instead of going quiet.
  const step = parkingStep({ active, entries, planNext }) ?? (active === null && planNext === null && facts.skipped.length > 0 ? { do: "wait", waiting: [] } : null);
  // With a human present the orphaned units are named with the one command that retires each, beside what goes on.
  const note = orphans.map(({ id, unit }) => ` Parked unit "${unit}" names a unit its plan no longer has, so pb takes it up no more: the human retires it with ${pbCommand(`unit drop ${id} '<why>'`)}.`).join("");
  if (step === null) return note === "" || active ? null : { do: "orphans", holds: false, action: `No parked unit can go on.${note} Then go on to the workflow.` };
  const said = stepAction(root, ledger, step, facts);
  return said === null ? null : { do: step.do, ...said, action: `${said.action}${note}` };
}

export function stepAction(root, ledger, step, { active, entries, planNext, planStop = null, plan, planProblems = [], skipped = [] }) {
  const goOn = `then run ${pbCommand("status --action")} and go on.`;
  if (step.do === "park") {
    // pb unit park puts away what the run left uncommitted and leaves the human's own changes where they are.
    return { holds: false, action: `The open unit waits on the human (${active.why}), and that never stops the work: other work can go on. Run ${pbCommand("unit park")}: it sets the unit aside with its branch and its run kept, and nothing is pushed; the human answers it from /pb-questions whenever they come back. Then run ${pbCommand("status --action")} and go on.` };
  }
  if (step.do === "switch") {
    const entry = entries.find(({ id }) => id === step.id);
    // The route it is on, by its one name (parked-view.mjs ROUTES), so status never guesses why a unit can go on.
    const why = ROUTES[entry.route] ?? "the human answered what it waited on";
    return { holds: false, action: `Parked unit "${entry.unit}" can go on now: ${why}. Run ${pbCommand(`unit switch ${step.id}`)}: it sets the open unit aside, if one is open, and brings "${entry.unit}" back with its branch checked out; ${goOn}` };
  }
  if (step.do === "plan-next") {
    return { holds: false, action: `No unit is open, and the plan has work that does not wait on the human: ${unitsWord(entries.length)} parked for the human stay where they are. Run ${pbCommand(`plan next ${plan}`)}, then open the unit and the run for its next task, "${planNext.title}", as it says, and go on with the plan.` };
  }
  const waiting = [...entries.filter(({ waiting: waits }) => waits), ...skipped.map((unit) => ({ unit, why: "set aside by a skip" }))];
  // A plan that does not read is why nothing else is found: the human hears that too, not only the units that wait.
  const broken = planProblems.length === 0 ? "" : ` The plan ${plan} reads with problems, so pb cannot look past them for other work: ${planProblems.slice(0, 3).join("; ")}.`;
  // With none waiting, the one reason is the plan's own: its problems, else what its picker stopped on, else its end.
  const reason = waiting.length > 0 ? `${unitsWord(waiting.length)} ${waiting.length === 1 ? "waits" : "wait"} on the human, and nothing else in the plan can go on without them: ${waiting.map(({ unit, why }) => `"${unit}"${why ? ` (${why})` : ""}`).join(", ")}.${broken}` : broken.trim() || (planStop === null ? `The plan ${plan} is done: no unit in it has work left.` : `${planStopMessage(root, plan, planStop)}\n`);
  return { holds: true, action: `${reason} Tell the human in plain words; they answer from /pb-questions. Then end the turn.` };
}
