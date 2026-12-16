// A run's task comes from its own record, never from a file another run left: a publish run's task is built from the unit
// and its plan tasks, and task.json is stamped with the run that took it, so a second run refuses it instead of reusing it.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearRunInputs, publishTask, retaskProblem, retaskedLedger, runEndProblem, runTask, stampedTask, takenTask, taskText, withoutStaleQuestions } from "../../shared-node/run-task.mjs";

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
// for it), and only to the unit's pb-named step, while nothing but intake and G:type judged the old text (live, 2026-12-16:
// unit #159 parked at G:type with intake done on a stale text, and pb refused the retask with no way out it could run).
describe("retaskProblem", () => {
  const NAMED = { description: "Mend 2 in fix/port: resolve the conflicts", context: "Keep both" };
  const run = (over = {}) => ({ kind: "code", task: "Publish T9b", stage: { name: "intake", status: "done" }, stages: [], gates: {}, commits: [], ...over });
  const judgedText = run({ stages: [{ name: "intake", status: "done" }], needsHuman: { gate: "G:type", reason: "classifier unsure", seq: 4 } });

  test("a code run with nothing judged yet takes the unit's named step, also after pb stage fail ended its first stage", () => {
    assert.equal(retaskProblem({ ledger: run(), named: NAMED }), null);
    assert.equal(retaskProblem({ ledger: run({ stage: { name: "intake", status: "failed" }, stages: [{ name: "intake", status: "failed" }] }), named: NAMED }), null);
  });

  test("intake done and G:type asked or answered judged only the stale text, so the run still takes the named step", () => {
    assert.equal(retaskProblem({ ledger: judgedText, named: NAMED }), null);
    assert.equal(retaskProblem({ ledger: { ...judgedText, gates: { "G:type": { passed: true } } }, named: NAMED }), null);
  });

  test("the named step's own commits (the mend pb committed inside the run) are no work on the stale text", () => {
    assert.equal(retaskProblem({ ledger: { ...judgedText, commits: ["a974252"] }, named: NAMED, namedCommits: ["a974252"] }), null);
  });

  for (const [why, ledger, named, pattern] of [
    ["no pb-named step", run(), null, /no step pb named/],
    ["a publish run", run({ kind: "publish" }), NAMED, /only a code run/],
    ["a stage running", run({ stage: { name: "intake", status: "active" } }), NAMED, /intake is running[\s\S]*stage fail/],
    ["a code stage done", run({ stage: { name: "code-scenarios", status: "done" }, stages: [{ name: "intake", status: "done" }, { name: "code-scenarios", status: "done" }] }), NAMED, /already did work/],
    ["a code stage failed", run({ stage: { name: "code-tdd", status: "failed" }, stages: [{ name: "intake", status: "done" }, { name: "code-tdd", status: "failed" }] }), NAMED, /already did work/],
    ["a later gate answered", run({ stages: [{ name: "intake", status: "done" }], gates: { "G:type": { passed: true }, "G:scenarios": { passed: true } } }), NAMED, /already did work/],
    ["a commit of its own", { ...judgedText, commits: ["b1"] }, NAMED, /already did work/],
    ["a human's commit", { ...judgedText, commits: ["a974252"], humanCommits: ["a974252"] }, NAMED, /already did work/],
    ["the task already the named one", run({ task: "Mend 2 in fix/port: resolve the conflicts\n\nKeep both" }), NAMED, /already/],
  ]) {
    test(`refused with ${why}`, () => {
      assert.match(retaskProblem({ ledger, named, namedCommits: why === "a human's commit" ? ["a974252"] : [] }), pattern);
    });
  }
});

// What pb run retask leaves: the named step as the task, the stale intake set to run again, its G:type question and answer
// gone, and the type unset, so the run restarts at intake on the right text.
describe("retaskedLedger", () => {
  const NAMED = { description: "Mend 2 in fix/port: resolve the conflicts", context: "Keep both" };
  const stale = {
    kind: "code", task: "Publish T9b", taskType: "new_feature", commits: ["a974252"],
    stage: { name: "intake", status: "done", runId: "wf-1", attempt: 1, startedAt: "2026-12-16T10:00:00Z" },
    stages: [{ name: "intake", status: "done" }], gates: { "G:type": { source: "auto", answer: "approve" } },
    needsHuman: { gate: "G:type", reason: "classifier unsure", seq: 4 },
  };

  test("the task is the named step and intake runs again, with nothing of the stale judgement left", () => {
    const after = retaskedLedger(stale, NAMED);
    assert.equal(after.task, taskText(NAMED));
    assert.equal(after.taskType, null);
    assert.deepEqual(after.gates, {});
    assert.equal(after.needsHuman, null);
    assert.deepEqual(after.stages, [{ name: "intake", status: "redo" }]);
    assert.deepEqual(after.stage, { ...stale.stage, status: "redo", runId: null });
    assert.deepEqual(after.commits, ["a974252"], "the named step's commits stay the run's");
  });

  test("a run whose intake never finished keeps its stage as it was", () => {
    const failed = { ...stale, stage: { ...stale.stage, status: "failed" }, stages: [{ name: "intake", status: "failed" }], gates: {}, needsHuman: null, taskType: null };
    assert.deepEqual(retaskedLedger(failed, NAMED), { ...failed, task: taskText(NAMED) });
  });

  test("a question at another gate stays asked", () => {
    const other = { gate: "G:config", reason: "approve the config", seq: 5 };
    assert.deepEqual(retaskedLedger({ ...stale, needsHuman: other }, NAMED).needsHuman, other);
  });
});

// The questions queued on the stale text go with it: only the open ones on that task; an answer stays on the record.
describe("withoutStaleQuestions", () => {
  test("drops the open questions asked on the stale task, keeping answered ones and other tasks' questions", () => {
    const unit = { branch: "fix/port", questions: [
      { gate: "G:type", task: "Publish T9b", step: "classify", ambiguity: "feature or fix?" },
      { gate: "guidance", task: "Publish T9b", step: "guidance carried over", ambiguity: "keep?", answer: "yes", answeredBy: "human" },
      { gate: "G:scenarios", task: "Task 3: Retry", step: "scenarios", ambiguity: "how many?" },
    ] };
    assert.deepEqual(withoutStaleQuestions(unit, "Publish T9b\n\nIts tasks: ..."), { ...unit, questions: unit.questions.slice(1) });
  });

  test("a unit with no question on the stale task is returned as it was", () => {
    const unit = { branch: "fix/port", questions: [{ gate: "G:type", task: "Other", step: "s", ambiguity: "a" }] };
    assert.equal(withoutStaleQuestions(unit, "Publish T9b"), unit);
    assert.equal(withoutStaleQuestions({ branch: "b" }, "Publish T9b").questions, undefined);
  });
});

// pb run end: a run ended with no task record and nothing lost; its commits stay on the branch and join the unit.
describe("runEndProblem", () => {
  const run = (over = {}) => ({ kind: "code", stage: { name: "code-tdd", status: "done" }, stop: null, ...over });

  test("an idle run of any kind ends", () => {
    for (const kind of ["code", "publish"]) assert.equal(runEndProblem({ ledger: run({ kind }) }), null);
  });

  for (const [why, ledger, pattern] of [
    ["a stage running", run({ stage: { name: "code-tdd", status: "active" } }), /code-tdd is running[\s\S]*stage fail/],
    ["a stop", run({ stop: { code: "attempt-cap", reason: "the tdd stage ran out of attempts", seq: 9 } }), /stopped[\s\S]*status --action/],
  ]) {
    test(`refused with ${why}`, () => {
      assert.match(runEndProblem({ ledger }), pattern);
    });
  }
});

// Every refusal pb run retask and pb run end give names a line that runs in the state it was given in: a verb that is not
// itself refused there, never a step that does not exist (live, 2026-12-16: "end it and open a new run" named no verb).
describe("retask and run end refusals are runnable", () => {
  const NAMED = { description: "Mend 2 in fix/port: resolve the conflicts" };
  const RUNNABLE = {
    "run end": (ledger) => runEndProblem({ ledger }) === null,
    "run retask": (ledger, named) => retaskProblem({ ledger, named }) === null,
    "stage fail": (ledger) => ledger.stage?.status === "active",
    "status --action": () => true,
    "run open --kind code": () => true,
  };
  const named = (text) => Object.keys(RUNNABLE).filter((verb) => text.includes(`pb.mjs ${verb}`));
  const STATES = [];
  for (const kind of ["code", "publish"]) {
    for (const stage of [{ name: "intake", status: "active" }, { name: "intake", status: "done" }, { name: "code-tdd", status: "done" }, { name: "code-tdd", status: "active" }]) {
      for (const commits of [[], ["c1"]]) {
        for (const stop of [null, { code: "attempt-cap", reason: "out of attempts", seq: 3 }]) {
          for (const withNamed of [true, false]) STATES.push({ ledger: { kind, task: "Publish T9b", stage, stages: [{ ...stage }], gates: {}, commits, stop }, named: withNamed ? NAMED : null });
        }
      }
    }
  }

  for (const { ledger, named: step } of STATES) {
    const label = `${ledger.kind} run, ${ledger.stage.name} ${ledger.stage.status}, ${ledger.commits.length} commits, ${ledger.stop ? "stopped" : "not stopped"}, ${step ? "a named step" : "no named step"}`;
    test(label, () => {
      for (const problem of [retaskProblem({ ledger, named: step }), runEndProblem({ ledger })].filter((x) => x !== null)) {
        const verbs = named(problem);
        assert.ok(verbs.length > 0, `names no pb line: ${problem}`);
        // A line after "pb stage fail first" runs once the stage failed, which also clears a stop.
        const failed = { ...ledger, stage: { ...ledger.stage, status: "failed" }, stop: null };
        for (const verb of verbs) {
          const state = verb !== "stage fail" && verbs.includes("stage fail") ? failed : ledger;
          assert.ok(RUNNABLE[verb](state, step), `names pb ${verb}, which is refused here: ${problem}`);
        }
      }
    });
  }
});
