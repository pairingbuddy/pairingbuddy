// What pb status --action and the stop hook say about parked units: park the open unit while it waits on the human and
// other work can go on, take a parked unit up at a task boundary, open the plan's next unit past the parked ones, or wait
// on the human when nothing else can go on. It reads the run, the parked store, the plan and git; it writes nothing.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { planFileOf } from "./plan-store.mjs";
import { readGitConfig } from "./gitconf.mjs";
import { capHolds, capOf, capReason, capWaitWords, unfinishedCount } from "./unfinished-cap.mjs";

import { PUBLISH_GATE, isPublishApproved, publishApproval } from "./gates.mjs";
import { isPublishRun } from "./ledger.mjs";
import { parkingStep } from "./parking.mjs";
import { entryFacts, parkedAnswerBlock, parkedEntries } from "./parked.mjs";
import { parkedPaths } from "./parked-paths.mjs";
import { parsePlan, planStep, stepPastHuman } from "./plan.mjs";
import { dependencyChainOf } from "./stack.mjs";
import { isStageActive } from "./stages.mjs";
import { unitPlanTasks } from "./next-unit.mjs";
import { CONFLICT_TASKS, baseTakeInMoves, conflictsPastTasks, suiteMendsSpent, tasksForConflicts } from "./unit-end.mjs";
import { SUITE_MENDS } from "./auto-route.mjs";
import { pbCommand } from "./verbs.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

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

// Whether the unit's last ended task is where HEAD stands, with no commit since in the open run: finished, green code.
function greenAtLastTask(root, unitFile, ledger) {
  const last = unitFile.tasks?.at(-1)?.headSha;
  if (typeof last !== "string" || (ledger !== null && (ledger.commits ?? []).length > 0)) return false;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === last;
  } catch {
    return false;
  }
}

const cleanTree = (root) => {
  try {
    return execFileSync("git", ["status", "--porcelain"], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === "";
  } catch {
    return false;
  }
};

// The open unit's first task still to do in the plan, or undefined.
const firstPending = (units, unitFile) => units?.find(({ unit }) => unit === unitFile?.unit)?.tasks.find(({ checked, skipped }) => !checked && !skipped);

// Why the open unit waits on the human, in plain words, and what it would be parked as; { busy } while a task runs in it,
// and { kind: "aside" } at a task boundary, where it waits on nobody.
function waitOf(ledger, unitFile, units, forced = null) {
  // Under auto, a hold the parking rule does not see on its own (a refusal, a crash past its reruns, a loop) is a wait too.
  if (forced !== null) return forced;
  const next = firstPending(units, unitFile);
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
export function parkingFacts(root, ledger, forced = null) {
  const entries = parkedEntries(root);
  const unitFile = jsonOr(join(root, ".pairingbuddy", "run", "unit.json"), null);
  if (entries.length === 0 && unitFile === null) return null;
  const plan = unitFile?.plan ?? entries.at(-1)?.plan;
  const { units, problems: planProblems } = planRead(root, plan);
  const waitedAsIs = unitFile === null && ledger === null ? null : waitOf(ledger, unitFile, units, unitFile === null ? null : forced);
  // A publish run with its base to take in, or that base's conflicts to resolve, waits on nobody: pb's own step comes first.
  const waited = waitedAsIs?.kind === "publish" && baseTakeInMoves(root) ? { busy: true } : waitedAsIs;
  // Conflicts a base merge left marked, still there after the tasks that tried them, are the human's decision.
  const unresolved = waited !== null && waited.busy !== true && unitFile !== null && conflictsPastTasks(root, unitFile, tasksForConflicts(root, unitFile)).length > 0;
  // So is a full suite still red at HEAD after the cap of Mend tasks.
  const redPastMends = !unresolved && waited !== null && waited.busy !== true && unitFile !== null && suiteMendsSpent(root, unitFile, ledger?.tests?.full);
  const wait = unresolved ? { kind: "decision", why: `its base merge left conflicts marked that ${CONFLICT_TASKS} tasks could not resolve` } : redPastMends ? { kind: "decision", why: `its full suite still fails at HEAD after ${SUITE_MENDS} Mend tasks` } : waited;
  // A decision on a unit whose last task ended green, with nothing after it, holds up none of its dependants.
  const green = wait?.kind === "decision" && unitFile !== null && greenAtLastTask(root, unitFile, ledger);
  const active = wait === null ? null : { unit: unitFile?.unit ?? null, kind: wait.kind, busy: wait.busy === true, waiting: wait.why !== undefined, why: wait.why, approved: wait.approved === true, green };
  const facts = entries.map((entry) => ({ ...entryFacts(root, entry, units), why: parkedPaths(entry.why, entry.id) }));
  const parkedNames = [...facts.map(({ unit }) => unit), ...(active?.waiting && active.unit ? [active.unit] : [])];
  const context = { plan, openUnit: active?.waiting ? null : unitFile, parked: parkedNames };
  // Units that wait on the human for more than their approval block what depends on them; a unit that depends on one is
  // passed over, so the plan's next independent unit is found (chaos soak, 2026-12-13: Report sat unbuilt behind Import,
  // which depended on a unit waiting on a decision).
  const blockers = new Set([...facts.filter(({ kind, green: done }) => kind !== "publish" && done !== true).map(({ unit }) => unit), ...(active?.waiting && active.kind !== "publish" && !active.green && active.unit ? [active.unit] : [])]);
  const planNext = units === null ? null : nextIndependent(units, context, blockers);
  return { active, entries: facts, planNext, plan, planProblems, cap: configuredCap(root) };
}

// The cap on unfinished units git-config.json sets (shared-node/unfinished-cap.mjs), read without writing the file: a file
// missing or refused leaves the default.
function configuredCap(root) {
  try {
    return capOf(readGitConfig(root));
  } catch {
    return capOf(null);
  }
}

// The cap on unfinished units as it stands now: { count, cap, holds }, with reason while it holds. The open unit and every
// parked one count, but a unit only queued for its first [HUMAN] task, never opened.
export function unfinishedCap(root) {
  const entries = parkedEntries(root).map((entry) => (entry.kind === "human-task" && typeof entry.branch !== "string" ? { queued: true } : {}));
  const count = unfinishedCount({ open: existsSync(join(root, ".pairingbuddy", "run", "unit.json")), entries });
  const cap = configuredCap(root);
  const holds = capHolds({ count, cap });
  return { count, cap, holds, ...(holds ? { reason: capReason({ count, cap }) } : {}) };
}

// The plan's next task past the parked units, passing over any unit that depends on a blocked one; null with none.
function nextIndependent(units, context, blockers) {
  const passed = [...context.parked];
  for (let tries = 0; tries <= units.length; tries += 1) {
    const ctx = { ...context, parked: passed };
    const stepped = planStep(units, ctx);
    const past = stepped?.next ? null : stepPastHuman(units, ctx, stepped?.stop);
    const next = past ?? stepped?.next ?? null;
    if (next === null || next === undefined) return null;
    const chain = dependencyChainOf(units, next.unit).map(({ unit }) => unit);
    if (!chain.some((name) => blockers.has(name))) return { unit: next.unit, title: next.title, chain };
    blockers.add(next.unit);
    passed.push(next.unit);
  }
  return null;
}

const unitsWord = (n) => (n === 1 ? "1 unit" : `${n} units`);

// The action for the parked units, with whether only the human moves the run on from it; null when the normal next action
// stands. ledger is the open run's (null with none).
// forced: under auto, the wait a hold stands for when the rule would not see it on its own ({ kind, why }), else null.
export function parkingAction(root, ledger, forced = null) {
  const facts = parkingFacts(root, ledger, forced);
  if (facts === null) return null;
  const { active, entries, planNext, plan, cap } = facts;
  const step = parkingStep({ active, entries, planNext, cap });
  if (step === null) return null;
  const said = stepAction(root, ledger, step, facts);
  return said === null ? null : { do: step.do, ...said };
}

function stepAction(root, ledger, step, { active, entries, planNext, plan, planProblems = [] }) {
  const goOn = `then run ${pbCommand("status --action")} and go on.`;
  if (step.do === "park") {
    // pb unit park puts away what the run left uncommitted and leaves the human's own changes where they are.
    return { holds: false, action: `The open unit waits on the human (${active.why}), and that never stops the work: other work can go on. Run ${pbCommand("unit park")}: it sets the unit aside with its branch and its run kept, and nothing is pushed; the human answers it from /pb-questions whenever they come back. Then run ${pbCommand("status --action")} and go on.` };
  }
  if (step.do === "switch") {
    if (!cleanTree(root)) return null;
    const entry = entries.find(({ id }) => id === step.id);
    const why = entry.rebuilt ? "pb itself changed since it stopped, so pb takes it up once more on the new build before asking the human" : entry.retryLater ?"pb set it aside for its own failure and tries it once more, with a note on what went wrong, now that no other work is left" : entry.approved ? "the human answered its G:publish" : entry.needsWork ? "it needs work: an answer to act on, a task added to it, or the unit it stacks on moved" : entry.kind === "aside" ? "it was set aside for another unit" : "the human answered what it waited on";
    return { holds: false, action: `Parked unit "${entry.unit}" can go on now: ${why}. Run ${pbCommand(`unit switch ${step.id}`)}: it sets the open unit aside, if one is open, and brings "${entry.unit}" back with its branch checked out; ${goOn}` };
  }
  if (step.do === "plan-next") {
    return { holds: false, action: `No unit is open, and the plan has work that does not wait on the human: ${unitsWord(entries.length)} parked for the human stay where they are. Run ${pbCommand(`plan next ${plan}`)}, then open the unit and the run for its next task, "${planNext.title}", as it says, and go on with the plan.` };
  }
  const waiting = entries.filter(({ waiting: waits }) => waits);
  const each = waiting.map(({ unit, why }) => `"${unit}"${why ? ` (${why})` : ""}`).join(", ");
  // Finish before starting: the plan has a unit to start, but the cap on unfinished units holds it.
  if (step.capped) return { holds: true, action: `${capWaitWords(waiting.length)}: ${each}. ${capReason(step.capped)}. Nothing was pushed. Tell the human in plain words that ${capWaitWords(waiting.length)}, and to type /pb-questions to answer them, then end the turn.${parkedAnswerBlock(root, waiting.map(({ id }) => id))}` };
  // A plan that does not read is why nothing else is found: the human hears that too, not only the units that wait.
  const broken = planProblems.length === 0 ? "" : ` The plan ${plan} reads with problems, so pb cannot look past them for other work: ${planProblems.slice(0, 3).join("; ")}.`;
  // Each waiting unit's own lines go with it, so no one guesses pb human approve, which answers only the open unit.
  return { holds: true, action: `${unitsWord(waiting.length)} ${waiting.length === 1 ? "waits" : "wait"} on the human, and nothing else in the plan can go on without them: ${each}.${broken} Nothing was pushed. Tell the human in plain words to type /pb-questions to answer them, then end the turn.${parkedAnswerBlock(root, waiting.map(({ id }) => id))}` };
}
