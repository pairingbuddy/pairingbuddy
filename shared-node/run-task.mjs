// A run's task, from the run's own record and never from a file another run left behind.
// - task.json is the session's way to hand pb run open a task. pb run open stamps it with the run that took it (run_id), so
//   a later run that finds the stamp refuses it instead of starting on another run's task.
// - A publish run's task is built from the unit record and its plan tasks: what its pull request is about.
// - The spike setup files are written inside a run, after G:type, for pb spike setup to read: the claim of a new run
//   clears any another run left (clearRunInputs), so pb spike setup only ever reads this run's.
// Every task is { description, context? }; the ledger stores taskText of it.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { kindOf } from "./human-queue.mjs";
import { taskTitle } from "./questions.mjs";
import { REDO_STATUS, withStageStatus } from "./stage-graph.mjs";
import { pbCommand } from "./verbs.mjs";

// The .pairingbuddy files a run's own session writes after the run opens, which no other run may hand it.
export const RUN_INPUT_FILES = ["spike-config.json", "spike-questions.json"];

// Removes the run input files in the .pairingbuddy directory and returns the names it removed.
export function clearRunInputs(pbDir) {
  const left = RUN_INPUT_FILES.filter((name) => existsSync(join(pbDir, name)));
  for (const name of left) rmSync(join(pbDir, name), { force: true });
  return left;
}

export const taskText = ({ description, context }) => [description, context].filter(Boolean).join("\n\n");

export const stampedTask = ({ description, context }, runId) => ({ description, ...(context ? { context } : {}), run_id: runId });

// { task } for a task.json no run has taken yet, or { problem } saying why it cannot be the new run's task.
export function takenTask(json, path) {
  if (typeof json?.description !== "string" || json.description === "") return { problem: `${path} has no description` };
  if (typeof json.run_id === "string" && json.run_id !== "") {
    return { problem: `${path} is the task of run ${json.run_id}, which already opened from it, so it is left from another run. Clean the state files and write the new task to it first` };
  }
  return { task: { description: json.description, ...(typeof json.context === "string" && json.context !== "" ? { context: json.context } : {}) } };
}

// The task a run opens with, from the one record its kind has: a publish run's from its unit (publish), a code run's from
// its plan task (planned) or else the unit's pb-named next step (named: a Mend of a base merge's conflicts), and only a
// code run with neither from task.json, the session's own (taskJson: its parsed contents, undefined with none). A task.json
// another run took is never any run's. { task } (null with none) or { problem }.
export function runTask({ kind, planned = null, named = null, publish = null, taskJson, path }) {
  if (kind === "publish") return { task: publish };
  const own = planned ?? named;
  if (own !== null) return { task: own };
  if (taskJson === undefined) return { task: null };
  return takenTask(taskJson, path);
}

const indented = (body) => body.split("\n").map((line) => `  ${line}`).join("\n");

// The unit's recorded tasks, each with the description its plan gives (planTasks: the plan's { title, body } rows).
export function publishTask(unit, planTasks) {
  const named = typeof unit.unit === "string" && unit.unit !== "";
  const tracer = named && typeof unit.tracer === "string" && unit.tracer !== "" ? ` (tracer ${unit.tracer})` : "";
  const description = named ? `Publish the pull request for PR: ${unit.unit}${tracer}` : `Publish the pull request for the unit on ${unit.branch}`;
  const bodies = new Map(planTasks.map(({ title, body }) => [title, body]));
  const rows = unit.tasks.map(({ title }) => title).filter(Boolean).map((title) => {
    const body = bodies.get(title);
    return body ? `- ${title}\n${indented(body)}` : `- ${title}`;
  });
  // The final checks pb ran because the human asked (pb final-check run): the draft says what ran and how it went.
  const checks = (unit.finalChecks ?? []).map(({ description, result, note }) => `- ${description}: ${result} (${note})`);
  return { description, context: ["Its tasks:", ...rows, ...(checks.length > 0 ? ["Final checks pb ran:", ...checks] : [])].join("\n") };
}

// The stage and gate that judge only a task's text: intake classifies it and G:type answers the classification. A run that
// went no further did no work on its task, so a retask may set them aside.
const TEXT_STAGE = "intake";
const TEXT_GATE = "G:type";

// Why the run did work on its task beyond judging its text, in words, or null when it did none: a stage past intake run
// (done or not), a gate past G:type answered, or a commit that is not the named step's own (namedCommits: the mend pb
// committed inside the run, which is the named step's work; a human's commit always counts).
function workOnTask({ ledger, namedCommits }) {
  const past = [...(ledger.stages ?? []).map(({ name }) => name), ledger.stage?.name ?? ""].filter((name) => name !== "" && name !== TEXT_STAGE);
  if (past.length > 0) return `its ${past[0]} stage ran`;
  const gates = Object.keys(ledger.gates ?? {}).filter((name) => name !== TEXT_GATE);
  if (gates.length > 0) return `its gate ${gates[0]} was answered`;
  const human = new Set(ledger.humanCommits ?? []);
  const own = (ledger.commits ?? []).filter((sha) => human.has(sha) || !namedCommits.includes(sha));
  if (own.length > 0) return `it has ${own.length === 1 ? "a commit" : `${own.length} commits`} of its own (${own.map((sha) => sha.slice(0, 7)).join(", ")})`;
  return null;
}

// The run as pb stage fail leaves it: the stage failed and any stop cleared.
const afterStageFail = (ledger) => ({ ...ledger, stage: { ...ledger.stage, status: "failed" }, stop: null });

// The way out of a run whose task cannot change, as the run stands: a running stage fails first, a stop clears as pb status
// --action says, and an idle run ends with pb run end.
function wayOut(ledger) {
  if (ledger.stop) return `the run has stopped (${ledger.stop.reason}): run ${pbCommand("status --action")}, which names how the stop clears`;
  return `end it with ${pbCommand("run end")} (its commits stay on the branch and join the unit), then open the run for the right task with ${pbCommand("run open --kind code")}`;
}

// Why pb run retask cannot set the open run's task to the unit's pb-named step (named, or null with none), or null when it
// can: a code run, no stage running, and nothing but intake and G:type judged the old text (workOnTask). Every refusal names
// a line that runs as the run stands.
export function retaskProblem({ ledger, named, namedCommits = [] }) {
  if (ledger.kind !== "code") return `only a code run takes the unit's named step, and the open run is a ${ledger.kind} run. Nothing was changed: run ${pbCommand("status --action")} and go on`;
  if (ledger.stage?.status === "active") {
    const failed = afterStageFail(ledger);
    const then = retaskProblem({ ledger: failed, named, namedCommits }) === null ? `then ${pbCommand("run retask")}` : `then, as the run does not take the named step, ${wayOut(failed)}`;
    return `its stage ${ledger.stage.name} is running on the old task. Nothing was changed: run ${pbCommand("stage fail")} first, ${then}`;
  }
  if (named === null) return `the unit has no step pb named (a Mend of a base merge's conflicts), so the run's task stays as it opened. Nothing was changed: to leave the run, ${wayOut(ledger)}`;
  const work = workOnTask({ ledger, namedCommits });
  if (work !== null) return `the run already did work on its task (${work}), so its task stays. Nothing was changed: ${wayOut(ledger)}`;
  if (ledger.task === taskText(named)) return `the run's task is already the unit's named step. Nothing was changed: run ${pbCommand("status --action")} and go on`;
  return null;
}

// The run's ledger once pb run retask set its task to the named step: an intake that finished on the old text runs again,
// and the G:type answer or question on it goes, with the type it gave. A stage that never finished is left as it was.
export function retaskedLedger(ledger, named) {
  const task = taskText(named);
  const intakeDone = (ledger.stages ?? []).some(({ name, status }) => name === TEXT_STAGE && status === "done");
  const { [TEXT_GATE]: _judged, ...gates } = ledger.gates ?? {};
  const asked = ledger.needsHuman?.gate === TEXT_GATE ? null : ledger.needsHuman;
  if (!intakeDone && gates === ledger.gates && asked === ledger.needsHuman) return { ...ledger, task };
  const stage = ledger.stage?.name === TEXT_STAGE ? { ...ledger.stage, runId: null } : ledger.stage;
  const redone = intakeDone ? withStageStatus({ ...ledger, stage }, TEXT_STAGE, REDO_STATUS) : ledger;
  return { ...redone, task, taskType: null, gates, needsHuman: asked };
}

// The unit with the open questions asked on the stale task taken off: they were built on the wrong text. Answered ones
// stay on the record. The unit itself when there is none.
export function withoutStaleQuestions(unit, staleTask) {
  const title = taskTitle(staleTask);
  const questions = Array.isArray(unit.questions) ? unit.questions : [];
  const kept = questions.filter((question) => kindOf(question) !== "question" || question.task !== title || typeof question.answer === "string");
  return kept.length === questions.length ? unit : { ...unit, questions: kept };
}

// Why pb run end cannot end the open run, or null when it can: a running stage fails first, and a stop is cleared as pb
// status --action says, never by ending the run around it.
export function runEndProblem({ ledger }) {
  if (ledger.stage?.status === "active") return `its stage ${ledger.stage.name} is running: run ${pbCommand("stage fail")} first, then ${pbCommand("run end")}. Nothing was changed`;
  if (ledger.stop) return `the run has stopped (${ledger.stop.reason}), and ending it would step around the stop. Nothing was changed: run ${pbCommand("status --action")}, which names how the stop clears`;
  return null;
}
