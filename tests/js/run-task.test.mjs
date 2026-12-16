// A run's task comes from its own record, never from a file another run left: a publish run's task is built from the unit
// and its plan tasks, and task.json is stamped with the run that took it, so a second run refuses it instead of reusing it.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearRunInputs, publishTask, stampedTask, takenTask, taskText } from "../../shared-node/run-task.mjs";

const PATH = ".pairingbuddy/task.json";

describe("publishTask", () => {
  const unit = { unit: "T8b: Retry uploads", tracer: "T8: Uploads", branch: "feat/retry-uploads", tasks: [{ title: "Task 118: Retry once" }, { title: "Task 119: Back off" }] };
  const planTasks = [
    { title: "Task 118: Retry once", body: "Retry a failed upload one time." },
    { title: "Task 119: Back off", body: "Wait longer each try.\nCap the wait at 30s." },
    { title: "Task 120: Other unit", body: "Not this unit's." },
  ];

  test("names the unit's PR line and tracer, then each recorded task with its plan description", () => {
    const task = publishTask(unit, planTasks);

    assert.equal(task.description, "Publish the pull request for PR: T8b: Retry uploads (tracer T8: Uploads)");
    assert.equal(task.context, "Its tasks:\n- Task 118: Retry once\n  Retry a failed upload one time.\n- Task 119: Back off\n  Wait longer each try.\n  Cap the wait at 30s.");
  });

  test("a task the plan no longer describes keeps its title alone", () => {
    assert.equal(publishTask(unit, []).context, "Its tasks:\n- Task 118: Retry once\n- Task 119: Back off");
  });

  test("a unit with no plan name is named by its branch, with no tracer", () => {
    const task = publishTask({ branch: "fix/port", tasks: [{ title: "Set the port" }] }, []);

    assert.equal(task.description, "Publish the pull request for the unit on fix/port");
    assert.equal(task.context, "Its tasks:\n- Set the port");
  });
});

describe("takenTask", () => {
  test("a task no run has taken gives its description and context", () => {
    assert.deepEqual(takenTask({ description: "Set the port", context: "It is in app.ini" }, PATH), { task: { description: "Set the port", context: "It is in app.ini" } });
  });

  test("a task another run already took is refused, naming that run and what to do", () => {
    const { problem } = takenTask({ description: "Mend 2: resolve the conflicts", run_id: "run-1" }, PATH);

    assert.match(problem, /task\.json is the task of run run-1/);
    assert.match(problem, /left from another run/);
    assert.match(problem, /write the new task/);
  });

  for (const [name, json] of [["no description", {}], ["a blank description", { description: "" }], ["a null body", null]]) {
    test(`a task.json with ${name} is a problem`, () => {
      assert.match(takenTask(json, PATH).problem, /task\.json has no description/);
    });
  }
});

describe("stampedTask and taskText", () => {
  test("the stamp carries the run that took the task, and the context only when there is one", () => {
    assert.deepEqual(stampedTask({ description: "Set the port", context: "It is in app.ini" }, "run-2"), { description: "Set the port", context: "It is in app.ini", run_id: "run-2" });
    assert.deepEqual(stampedTask({ description: "Set the port" }, "run-2"), { description: "Set the port", run_id: "run-2" });
  });

  test("the task text is the description, a blank line, then the context", () => {
    assert.equal(taskText({ description: "Set the port", context: "It is in app.ini" }), "Set the port\n\nIt is in app.ini");
    assert.equal(taskText({ description: "Set the port" }), "Set the port");
  });
});

// The spike setup files are written inside a run, after G:type, and pb spike setup reads them: one a former spike left
// must never become this run's setup, so the claim of a new run clears them and names what it cleared.
describe("clearRunInputs", () => {
  test("removes the per-run input files another run left and keeps the files that outlive a task", () => {
    const dir = mkdtempSync(join(tmpdir(), "run-task-"));
    for (const name of ["spike-config.json", "spike-questions.json", "test-config.json", "human-guidance.json", "task.json"]) writeFileSync(join(dir, name), "{}");

    const cleared = clearRunInputs(dir);

    assert.deepEqual(cleared, ["spike-config.json", "spike-questions.json"]);
    assert.deepEqual(readdirSync(dir).sort(), ["human-guidance.json", "task.json", "test-config.json"]);
    rmSync(dir, { recursive: true, force: true });
  });

  test("clears nothing when no run left any", () => {
    const dir = mkdtempSync(join(tmpdir(), "run-task-"));

    assert.deepEqual(clearRunInputs(dir), []);
    rmSync(dir, { recursive: true, force: true });
  });
});
