// Scenario: re-plan rewrites only unchecked tasks. Checked tasks and PR: lines survive byte for byte.
// Pure rules of the merge of a re-planned task list into a plan that holds checked and unchecked tasks.
import { test } from "node:test";
import assert from "node:assert/strict";

test("checked-tasks-byte-identical", () => {
  assert.fail("not implemented: merging a re-planned task list leaves every checked task block byte-identical, including its description, criteria and files lines");
});

test("unchecked-tasks-replaced", () => {
  assert.fail("not implemented: unchecked tasks are replaced by the re-planned ones while checked tasks keep their position and order");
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
