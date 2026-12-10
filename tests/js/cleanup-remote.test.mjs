import { test } from "node:test";
import assert from "node:assert/strict";
import * as publish from "../../shared-node/publish.mjs";

// Scenario remote-branch-practice: a remote branch is deleted only when the recorded practice says so, and never when the
// host already deletes head branches on merge.

// When the host deletes head branches on merge, pb issues no remote delete whatever cleanup.remote_branch says.
test("host-auto-deletes-no-action", () => {
  const cases = [
    { practice: "delete", why: "no remote delete although the recorded practice is delete, since the host does it" },
    { practice: "keep", why: "no remote delete when the recorded practice is keep" },
    { practice: undefined, why: "no remote delete and nothing to ask when no practice is recorded" },
  ];

  for (const { practice, why } of cases) {
    const action = publish.remoteBranchAction({ hostDeletesHeadBranches: true, practice });

    assert.equal(action, "none", `practice ${String(practice)}: ${why}`);
  }
});

// With host auto-delete off and cleanup.remote_branch delete, pb deletes the unit's remote branch.
test("remote-delete-recorded", () => {
  const action = publish.remoteBranchAction({ hostDeletesHeadBranches: false, practice: publish.REMOTE_BRANCH_PRACTICE_DELETE });

  assert.equal(action, publish.REMOTE_BRANCH_DELETE, "host auto-delete off and recorded practice delete: pb deletes the unit's remote branch");
});

// With cleanup.remote_branch keep, the remote branch is left.
test("remote-keep-recorded", () => {
  const action = publish.remoteBranchAction({ hostDeletesHeadBranches: false, practice: "keep" });

  assert.equal(action, publish.REMOTE_BRANCH_NO_ACTION, "host auto-delete off and recorded practice keep: the remote branch is left");
});

// With no recorded practice and host auto-delete off, bootstrap reports the practice as unknown to be identified from the
// repo or asked once; nothing is deleted meanwhile.
test("remote-practice-unrecorded-asks-once", () => {
  const action = publish.remoteBranchAction({ hostDeletesHeadBranches: false, practice: undefined });

  assert.equal(
    action,
    publish.REMOTE_BRANCH_ASK,
    "host auto-delete off and no recorded practice: the practice is reported as unknown to identify or ask once, and nothing is deleted",
  );
  assert.notEqual(action, publish.REMOTE_BRANCH_DELETE, "nothing is deleted while the practice is unknown");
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
