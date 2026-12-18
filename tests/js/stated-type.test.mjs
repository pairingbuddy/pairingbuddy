import { test } from "node:test";
import assert from "node:assert/strict";

import { pbTypeLine, statedType, statedTypeSource, withStatedType } from "../../shared-node/stated-type.mjs";

const TYPES = ["new_feature", "bug_fix", "refactoring", "config_change", "spike"];

test("stated-type-reads-a-plan-task-type-line", () => {
  const task = "Task 7: Cache the build output\n\nOnly files under `.ci/` change.\n  Type: config_change. Only CI files change.\n";

  assert.equal(statedType(task, TYPES), "config_change", "the plan task's Type: line names the type");
});

test("stated-type-ignores-a-type-that-is-not-a-task-type", () => {
  assert.equal(statedType("Task 3: Tidy\n\nType: chore.\n", TYPES), null, "a stated word that is no task type is no stated type");
});

test("stated-type-is-null-without-a-type-line", () => {
  assert.equal(statedType("Task 3: Add a cache\n\nThe type of cache is up to you.\n", TYPES), null, "a task with no Type: line states no type");
});

test("the stated type says who stated it: the human at G:type, pb in a task it wrote, else the approved plan", () => {
  assert.equal(statedTypeSource(withStatedType("Task 3: Add a cache", "new_feature"), TYPES), "human");
  assert.equal(statedTypeSource(`Mend 1 in Export: the full suite fails at HEAD abc1234\n\n  ${pbTypeLine("bug_fix", "a red suite is a bug to fix")}`, TYPES), "pb");
  assert.equal(statedTypeSource("Task 7: Cache\n\nType: config_change.", TYPES, { path: "docs/plans/p.md", title: "Plan" }), "plan");
  assert.equal(statedTypeSource("Cache the build\n\nType: config_change.", TYPES, { path: "", title: "" }), "task", "with no plan, the line is the task's own");
  assert.equal(statedTypeSource("Task 3: Add a cache", TYPES), null);
});

test("pb's own type line is a stated type, and the human's answer added later stands over it", () => {
  const pbs = `Mend 1 in Export: x\n\n  ${pbTypeLine("bug_fix", "a red suite is a bug to fix")}`;

  assert.equal(statedType(pbs, TYPES), "bug_fix");
  assert.equal(statedType(withStatedType(pbs, "refactoring"), TYPES), "refactoring");
});
