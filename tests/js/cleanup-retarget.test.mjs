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
  const attempted = [];
  const runStep = (step) => {
    attempted.push(step);
    return step.step === "retarget" ? { ok: false, message: "gh: could not retarget PR 12" } : { ok: true };
  };

  const result = publish.runRemoteCleanupSteps(steps, runStep);

  assert.deepEqual(
    attempted,
    [{ step: "retarget", number: 12, base: "main" }],
    "only the one failed retarget was attempted, so no delete step ran and the parent's remote branch is kept",
  );
  assert.equal(result.ok, false, "the failed retarget makes the clean-up fail");
  assert.deepEqual(result.failed, { step: "retarget", number: 12, base: "main" }, "the failure names the retarget step that failed");
  assert.match(result.message, /could not retarget PR 12/, "the failure message from the host is reported");
});

// A merged unit with no stacked child issues no retarget.
test("no-child-no-retarget", () => {
  const steps = publish.remoteCleanupSteps({ action: publish.REMOTE_BRANCH_DELETE, branch: "feat/unit-a", base: "main", childPrs: [] });

  assert.deepEqual(
    steps,
    [{ step: "delete", branch: "feat/unit-a" }],
    "with no stacked child the steps hold only the delete, no retarget",
  );
});
