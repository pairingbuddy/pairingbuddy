// A step a stage leaves out on purpose has its reason as its evidence: no check asks for the step's return or its review.
// Live, 2026-12-17: one /pairingbuddy:code task after another, each starting "Type: new_feature", no plan. Intake ran no
// classifier on the stated type, the report called the classification review "uncovered", and G:type asked the human
// "One review did not get done" on every task, so the auto run stood still until they came back.
import { test } from "node:test";
import assert from "node:assert/strict";

import { reviewSkipOf, skippedSteps, skippedStepOf } from "../../shared-node/skipped-steps.mjs";
import { statedOf } from "../../shared-node/stated-type.mjs";

const TYPES = ["config_change", "bug_fix", "new_feature", "refactoring", "spike"];
const NO_PLAN = { path: "", title: "" };
const A_PLAN = { path: "docs/plans/p.md", title: "Plan" };

test("a task that states its type, run with no plan, states it on its own line", () => {
  assert.deepEqual(statedOf({ task: "Type: new_feature\n\nAdd the annex.", plan: NO_PLAN }, TYPES), { type: "new_feature", by: "task" });
});

test("a plan task's Type: line is the approved plan's", () => {
  assert.deepEqual(statedOf({ task: "Task 3: Add the annex\n\nType: new_feature", plan: A_PLAN }, TYPES), { type: "new_feature", by: "plan" });
});

test("the human's answer and pb's own line say who stated them, with or without a plan", () => {
  for (const plan of [NO_PLAN, A_PLAN]) {
    assert.equal(statedOf({ task: "Add it\n\nType: bug_fix (your answer at G:type)", plan }, TYPES).by, "human");
    assert.equal(statedOf({ task: "Mend 1\n\nType: bug_fix (pb's own: a red suite)", plan }, TYPES).by, "pb");
  }
});

test("a task with no stated type has none", () => {
  assert.equal(statedOf({ task: "Add the annex.", plan: NO_PLAN }, TYPES), null);
});

test("intake on a stated type skips the classifier and its review, with the stated type as the reason", () => {
  for (const by of ["task", "plan", "human", "pb"]) {
    const skips = skippedSteps("intake", { stated: { type: "new_feature", by } });

    assert.equal(skippedStepOf(skips, "artifact:classify-task")?.reviewed, true, `stated by ${by}`);
    assert.match(reviewSkipOf(skips).reason, /states its type, new_feature/);
  }
});

test("intake with no stated type skips nothing: a classification pb made itself keeps its review", () => {
  const skips = skippedSteps("intake", { stated: null });

  assert.deepEqual(skips, []);
  assert.equal(reviewSkipOf(skips), null);
});

test("a refactoring whose scope planned no step skips the step's checkpoint, and no review", () => {
  const skips = skippedSteps("code-refactor-apply", { refactorSteps: 0 });

  assert.match(skippedStepOf(skips, "checkpoint:refactor-step").reason, /planned no refactoring step/);
  assert.equal(reviewSkipOf(skips), null);
});

test("a refactoring with planned steps skips nothing", () => {
  assert.deepEqual(skippedSteps("code-refactor-apply", { refactorSteps: 2 }), []);
  assert.deepEqual(skippedSteps("code-refactor-apply", { refactorSteps: null }), []);
});

test("a stated type skips nothing outside intake: every later stage's review still runs", () => {
  for (const stage of ["code-scenarios", "code-tdd", "code-safety-net", "pr-draft"]) assert.deepEqual(skippedSteps(stage, { stated: { type: "new_feature", by: "task" } }), [], stage);
});
