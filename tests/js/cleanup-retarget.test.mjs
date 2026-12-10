import { test } from "node:test";
import assert from "node:assert/strict";

// Scenario stacked-retarget: a stacked child's PR is retargeted before its parent's branch is deleted.

// When the merged unit has an open stacked child PR, the child PR is retargeted to the merged unit's base, and that step
// comes before any deletion of the parent's remote branch.
test("child-retargeted-before-parent-delete", () => {
  assert.fail("not implemented: child-retargeted-before-parent-delete");
});

// If retargeting the child fails, the parent's remote branch is not deleted and the failure is reported.
test("retarget-failure-keeps-parent-branch", () => {
  assert.fail("not implemented: retarget-failure-keeps-parent-branch");
});

// A merged unit with no stacked child issues no retarget.
test("no-child-no-retarget", () => {
  assert.fail("not implemented: no-child-no-retarget");
});
