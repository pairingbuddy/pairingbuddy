// Scenario: re-plan rewrites only unchecked tasks. Checked tasks and PR: lines survive byte for byte.
// Pure rules of the merge of a re-planned task list into a plan that holds checked and unchecked tasks.
import { test } from "node:test";
import assert from "node:assert/strict";

test("checked-tasks-byte-identical", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const checkedOne = [
    "- [x] **Task 1: Finished work**",
    "  Done  already,   with odd   spacing.",
    "  Acceptance: it works\t",
    "  Files: a.mjs",
  ].join("\n");
  const checkedTwo = ["- [X] **Task 2: Also finished**", "  Files: b.mjs"].join("\n");
  const plan = ["# Plan", "", "## Unit A", "", checkedOne, "", checkedTwo, "", "- [ ] **Task 3: Open work**", "  Files: c.mjs", ""].join("\n");
  const replanned = [
    "# Plan",
    "",
    "## Unit A",
    "",
    "- [x] **Task 1: Finished work**",
    "  Done already.",
    "  Files: a.mjs",
    "",
    checkedTwo,
    "",
    "- [ ] **Task 3: Reworked open work**",
    "  Files: c.mjs, d.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(plan, replanned);

  assert.ok(merged.plan.includes(checkedOne), "the first checked task block is byte-identical, description, criteria and files lines included");
  assert.ok(merged.plan.includes(checkedTwo), "the second checked task block is byte-identical");
});

test("unchecked-tasks-replaced", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const checkedOne = ["- [x] **Task 1: Finished work**", "  Files: a.mjs"].join("\n");
  const checkedTwo = ["- [x] **Task 2: Also finished**", "  Files: b.mjs"].join("\n");
  const plan = [
    "# Plan",
    "",
    checkedOne,
    "",
    "- [ ] **Task 3: Old open work**",
    "  Files: c.mjs",
    "",
    checkedTwo,
    "",
    "- [ ] **Task 4: Old last work**",
    "  Files: d.mjs",
    "",
  ].join("\n");
  const replanned = [
    "# Plan",
    "",
    checkedOne,
    "",
    "- [ ] **Task 3: New open work**",
    "  Files: c.mjs, e.mjs",
    "",
    checkedTwo,
    "",
    "- [ ] **Task 4: New last work**",
    "  Files: f.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(plan, replanned).plan;

  assert.ok(merged.includes("**Task 3: New open work**"), "the first unchecked task is the re-planned one");
  assert.ok(merged.includes("**Task 4: New last work**"), "the second unchecked task is the re-planned one");
  assert.ok(!merged.includes("Old open work") && !merged.includes("Old last work"), "the old unchecked tasks are gone");
  const titles = merged.split("\n").filter((l) => l.startsWith("- [")).map((l) => /Task (\d+)/.exec(l)[1]);
  assert.deepEqual(titles, ["1", "3", "2", "4"], "checked tasks keep their position and order among the tasks");
});

test("pr-lines-kept", () => {
  assert.fail("not implemented: every '#### PR:' heading line and PR line in the plan is still present, in the same place, after the re-plan merge");
});

test("replan-tries-to-change-checked-task", () => {
  assert.fail("not implemented: a re-planned output that edits or drops a checked task is discarded for that task, the original checked task is kept, and a note is reported instead of stopping");
});

test("replan-all-checked", () => {
  assert.fail("not implemented: a plan with every task checked has nothing to rewrite and is returned unchanged");
});
