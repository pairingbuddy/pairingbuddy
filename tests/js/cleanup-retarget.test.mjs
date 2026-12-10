import { test } from "node:test";
import assert from "node:assert/strict";
import * as publish from "../../shared-node/publish.mjs";

// Scenario stacked-retarget: a stacked child's PR is retargeted before its parent's branch is deleted.

// When the merged unit has an open stacked child PR, the child PR is retargeted to the merged unit's base, and that step
// comes before any deletion of the parent's remote branch.
test("child-retargeted-before-parent-delete", () => {
  const childPrs = [{ number: 12, headRefName: "feat/unit-b", baseRefName: "feat/unit-a" }];

  const steps = publish.remoteCleanupSteps({ action: publish.REMOTE_BRANCH_DELETE, branch: "feat/unit-a", base: "main", childPrs });

  assert.deepEqual(
    steps,
    [
      { step: "retarget", number: 12, base: "main" },
      { step: "delete", branch: "feat/unit-a" },
    ],
    "the child PR is retargeted to the merged unit's base, then the merged unit's remote branch is deleted",
  );
});

// If retargeting the child fails, the parent's remote branch is not deleted and the failure is reported.
test("retarget-failure-keeps-parent-branch", () => {
  const childPrs = [{ number: 12, headRefName: "feat/unit-b", baseRefName: "feat/unit-a" }];
  const steps = publish.remoteCleanupSteps({ action: publish.REMOTE_BRANCH_DELETE, branch: "feat/unit-a", base: "main", childPrs });
  const ran = [];

  const result = publish.runRemoteCleanupSteps(steps, (step) => {
    ran.push(step);
    return step.step === "retarget" ? { ok: false, message: "gh: could not retarget PR 12" } : { ok: true };
  });

  assert.equal(result.ok, false, "a failed retarget fails the clean-up");
  assert.deepEqual(result.failed, { step: "retarget", number: 12, base: "main" }, "the failure names the retarget step");
  assert.match(result.message, /could not retarget PR 12/, "the failure message from the step is reported");
  assert.equal(
    ran.some((step) => step.step === "delete"),
    false,
    "the parent's remote branch is not deleted after the retarget failed",
  );
});

// A merged unit with no stacked child issues no retarget.
test("no-child-no-retarget", () => {
  const steps = publish.remoteCleanupSteps({ action: publish.REMOTE_BRANCH_DELETE, branch: "feat/unit-a", base: "main", childPrs: [] });

  assert.deepEqual(
    steps,
    [{ step: "delete", branch: "feat/unit-a" }],
    "with no stacked child PR, the clean-up only deletes the merged unit's remote branch and issues no retarget",
  );
});
