import { test } from "node:test";
import assert from "node:assert/strict";
import * as publish from "../../shared-node/publish.mjs";

// Scenario stacked-retarget: a stacked child's PR is retargeted before its parent's branch is deleted.

// When the merged unit has an open stacked child PR, the child PR is retargeted to the merged unit's base, and that step
// comes before any deletion of the parent's remote branch.
test("child-retargeted-before-parent-delete", () => {
  const childPrs = [{ number: 12, headRefName: "feat/unit-b", baseRefName: "feat/unit-a" }];

  const steps = publish.remoteCleanupSteps({ action: publish.REMOTE_BRANCH_DELETE, branch: "feat/unit-a", base: "main", childPrs });

  const retargetAt = steps.findIndex((step) => step.step === "retarget");
  const deleteAt = steps.findIndex((step) => step.step === "delete");
  assert.notEqual(retargetAt, -1, "the open stacked child PR is retargeted");
  assert.notEqual(deleteAt, -1, "the parent's remote branch is deleted");
  assert.deepEqual(steps[retargetAt], { step: "retarget", number: 12, base: "main" }, "the child PR is retargeted to the merged unit's base");
  assert.ok(retargetAt < deleteAt, "the retarget comes before the deletion of the parent's remote branch");
  assert.equal(steps[deleteAt].branch, "feat/unit-a", "the branch deleted is the merged unit's");
});

// If retargeting the child fails, the parent's remote branch is not deleted and the failure is reported.
test("retarget-failure-keeps-parent-branch", () => {
  assert.fail("placeholder: not implemented");
});

// A merged unit with no stacked child issues no retarget.
test("no-child-no-retarget", () => {
  assert.fail("placeholder: not implemented");
});
