// A run's task comes from its own record, never from a file another run left: a publish run's task is built from the unit
// and its plan tasks, and task.json is stamped with the run that took it, so a second run refuses it instead of reusing it.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearRunInputs, publishTask, retaskProblem, runTask, stampedTask, takenTask, taskText } from "../../shared-node/run-task.mjs";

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

// Every run kind, reached every way a session reaches pb run open (live, 2026-12-16: after pb unit switch, a code run for a
// unit whose next step was pb's Mend 2 took another unit's publish text left in task.json). Each way leaves task.json in
// one of these states; whatever it holds, a kind with a task of its own record (a plan task, the unit's pb-named step, the
// publish task) takes that, and a task.json another run took is never any run's.
describe("runTask: every run kind, every way to run open", () => {
  const PLANNED = { description: "Task 7: Retry once", context: "Retry a failed upload." };
  const NAMED = { description: "Mend 2 in fix/port: resolve the conflicts the merge of origin/main left at 137346b", context: "Keep both" };
  const PUBLISH = { description: "Publish the pull request for the unit on fix/port", context: "Its tasks:\n- Set the port" };
  const OWN = { description: "Set the port" };
  const OTHER_RUN = { description: "Publish T9b Many explorations", run_id: "run-of-t9b" };
  // What task.json holds when run open is reached each way. pb moves task.json with a parked unit, so a switch or an
  // unpark brings back the unit's own (or none); go-on and a take-in after take-base find the ended run's, stamped.
  const WAYS = {
    fresh: [undefined, OWN],
    "unit switch": [undefined, OWN, OTHER_RUN],
    unpark: [undefined, OWN, OTHER_RUN],
    "go-on": [OTHER_RUN],
    "after take-base": [OTHER_RUN],
  };
  const KINDS = {
    "code with a plan task": { kind: "code", planned: PLANNED, expect: () => PLANNED },
    "code with a pb-named step": { kind: "code", named: NAMED, expect: () => NAMED },
    publish: { kind: "publish", publish: PUBLISH, expect: () => PUBLISH },
    "code with neither": { kind: "code", expect: (json) => (json === OWN ? OWN : json === undefined ? null : "refused") },
  };

  for (const [way, states] of Object.entries(WAYS)) {
    for (const [name, { expect, ...input }] of Object.entries(KINDS)) {
      for (const taskJson of states) {
        const held = taskJson === undefined ? "no task.json" : taskJson.run_id ? "another run's task.json" : "the session's task.json";
        test(`${way}, ${name}, ${held}`, () => {
          const result = runTask({ ...input, taskJson, path: PATH });
          const want = expect(taskJson);

          if (want === "refused") assert.match(result.problem, /left from another run/);
          else assert.deepEqual(result, { task: want });
          assert.notEqual(result.task?.description, OTHER_RUN.description, "another run's task is never taken");
        });
      }
    }
  }
});

// pb run retask: the one way to set a code run's task right once it opened on the wrong one (task.json is never rewritten
// for it), and only to the unit's pb-named step, while nothing was judged on the old task.
describe("retaskProblem", () => {
  const NAMED = { description: "Mend 2 in fix/port: resolve the conflicts", context: "Keep both" };
  const run = (over = {}) => ({ kind: "code", task: "Publish T9b", stage: { name: "intake", status: "done" }, stages: [], gates: {}, ...over });

  test("a code run with nothing judged yet takes the unit's named step, also after pb stage fail ended its first stage", () => {
    assert.equal(retaskProblem({ ledger: run(), named: NAMED }), null);
    assert.equal(retaskProblem({ ledger: run({ stage: { name: "intake", status: "failed" }, stages: [{ name: "intake", status: "failed" }] }), named: NAMED }), null);
  });

  for (const [why, ledger, named, pattern] of [
    ["no pb-named step", run(), null, /no step pb named/],
    ["a publish run", run({ kind: "publish" }), NAMED, /only a code run/],
    ["a stage running", run({ stage: { name: "intake", status: "active" } }), NAMED, /intake is running[\s\S]*stage fail/],
    ["a stage done", run({ stages: [{ name: "intake", status: "done" }] }), NAMED, /already judged/],
    ["a gate answered", run({ gates: { "G:type": { passed: true } } }), NAMED, /already judged/],
    ["the task already the named one", run({ task: "Mend 2 in fix/port: resolve the conflicts\n\nKeep both" }), NAMED, /already/],
  ]) {
    test(`refused with ${why}`, () => {
      assert.match(retaskProblem({ ledger, named }), pattern);
    });
  }
});
