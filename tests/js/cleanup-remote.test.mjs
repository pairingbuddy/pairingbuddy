import { test } from "node:test";
import assert from "node:assert/strict";
import * as publish from "../../shared-node/publish.mjs";

// Scenario remote-branch-practice: a remote branch is deleted only when the recorded practice says so, and never when the
// host already deletes head branches on merge.

// When the host deletes head branches on merge, pb issues no remote delete whatever cleanup.remote_branch says.
test("host-auto-deletes-no-action", () => {
  assert.equal(typeof publish.remoteBranchAction, "function", "publish.mjs exports remoteBranchAction, the remote clean-up decision");
  const hostDeletes = { hostDeletesHeadBranches: true };

  const withDelete = publish.remoteBranchAction({ ...hostDeletes, practice: "delete" });
  const withKeep = publish.remoteBranchAction({ ...hostDeletes, practice: "keep" });
  const withNoPractice = publish.remoteBranchAction({ ...hostDeletes, practice: undefined });

  assert.equal(withDelete, "none", "no remote delete although the recorded practice is delete, since the host does it");
  assert.equal(withKeep, "none", "no remote delete when the recorded practice is keep");
  assert.equal(withNoPractice, "none", "no remote delete and nothing to ask when no practice is recorded");
});

// With host auto-delete off and cleanup.remote_branch delete, pb deletes the unit's remote branch.
test("remote-delete-recorded", () => {
  assert.fail("placeholder: not implemented");
});

// With cleanup.remote_branch keep, the remote branch is left.
test("remote-keep-recorded", () => {
  assert.fail("placeholder: not implemented");
});

// With no recorded practice and host auto-delete off, bootstrap reports the practice as unknown to be identified from the
// repo or asked once; nothing is deleted meanwhile.
test("remote-practice-unrecorded-asks-once", () => {
  assert.fail("placeholder: not implemented");
});

// Recording the identified or answered practice writes cleanup.remote_branch to git-config and later runs follow it
// without asking.
test("remote-practice-recorded-after-answer", () => {
  assert.fail("placeholder: not implemented");
});

// A remote branch the host already removed does not fail clean-up.
test("remote-delete-already-gone", () => {
  assert.fail("placeholder: not implemented");
});
