import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as publish from "../../shared-node/publish.mjs";
import { cleanUpMergedUnit } from "./cleanup-cli-fixture.mjs";
import { remoteRef } from "./publishable-unit-fixture.mjs";
import { git, unitFile } from "./publish-fixture.mjs";
import { existsSync } from "node:fs";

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

// Through the CLI: the child PR the host lists is retargeted to the merged unit's base, and only then is the remote branch deleted.

const childOf = (branch) => [{ number: 12, headRefName: "feat/unit-b", baseRefName: branch }];

test("cli-child-retargeted-then-parent-branch-deleted", () => {
  const { repo, branch, gh, result, out } = cleanUpMergedUnit({ cleanup: { remote_branch: "delete" }, childPrs: childOf });

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(out.result, "cleaned", `the unit is cleaned, stdout ${result.stdout}`);
  const edits = gh.calls().filter(({ argv }) => argv[0] === "pr" && argv[1] === "edit");
  assert.deepEqual(edits.map(({ argv }) => argv.slice(2)), [["12", "--base", "main"]], "the child PR is retargeted to the merged unit's base");
  assert.deepEqual(out.remote.steps, [{ step: "retarget", number: 12, base: "main" }, { step: "delete", branch }], "the retarget comes before the delete");
  assert.equal(remoteRef(repo, `refs/heads/${branch}`), null, "the parent's remote branch is deleted after the retarget");
});

test("cli-retarget-failure-keeps-parent-branch", () => {
  const { repo, branch, result, out } = cleanUpMergedUnit({ cleanup: { remote_branch: "delete" }, childPrs: childOf, failGh: "pr edit" });

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(out.result, "kept", `a failed retarget keeps the unit, stdout ${result.stdout}`);
  assert.match(out.reason, /could not retarget PR 12/, "the failure is reported");
  assert.notEqual(remoteRef(repo, `refs/heads/${branch}`), null, "the parent's remote branch is not deleted after the retarget failed");
  assert.equal(existsSync(unitFile(repo)), true, "the unit stays open for a retry");
  assert.notEqual(git({ dir: repo.rootDir }, "branch", "--list", branch), "", "the local branch is kept too");
});

test("cli-no-child-no-retarget", () => {
  const { gh, result, out } = cleanUpMergedUnit({ cleanup: { remote_branch: "delete" } });

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(out.result, "cleaned", `the unit is cleaned, stdout ${result.stdout}`);
  assert.equal(gh.calls().some(({ argv }) => argv[0] === "pr" && argv[1] === "edit"), false, "with no stacked child PR no retarget is issued");
});
