// A run's task, from the run's own record and never from a file another run left behind.
// - task.json is the session's way to hand pb run open a task. pb run open stamps it with the run that took it (run_id), so
//   a later run that finds the stamp refuses it instead of starting on another run's task.
// - A publish run's task is built from the unit record and its plan tasks: what its pull request is about.
// - The spike setup files are written inside a run, after G:type, for pb spike setup to read: the claim of a new run
//   clears any another run left (clearRunInputs), so pb spike setup only ever reads this run's.
// Every task is { description, context? }; the ledger stores taskText of it.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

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
  return { description, context: ["Its tasks:", ...rows].join("\n") };
}

// Why pb run retask cannot set the open run's task to the unit's pb-named step (named, or null with none), or null when it
// can: a code run, no stage running, and nothing judged on the old task yet (no stage done, no gate answered). A stage
// pb stage fail ended judged nothing.
export function retaskProblem({ ledger, named }) {
  if (named === null) return "the unit has no step pb named (a Mend of a base merge's conflicts), so the run's task stays as it opened. Nothing was changed";
  if (ledger.kind !== "code") return `only a code run takes the unit's named step, and the open run is a ${ledger.kind} run. Nothing was changed`;
  if (ledger.stage?.status === "active") return `its stage ${ledger.stage.name} is running on the old task: run pb stage fail first, then pb run retask. Nothing was changed`;
  if ((ledger.stages ?? []).some(({ status }) => status === "done") || Object.keys(ledger.gates ?? {}).length > 0) return "the run already judged work on its task (a stage done or a gate answered), so its task stays: end it and open a new run. Nothing was changed";
  if (ledger.task === taskText(named)) return "the run's task is already the unit's named step. Nothing was changed";
  return null;
}
