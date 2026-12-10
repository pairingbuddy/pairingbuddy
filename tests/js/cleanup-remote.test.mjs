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
});

// Recording the identified or answered practice writes cleanup.remote_branch to git-config and later runs follow it
// without asking.
test("remote-practice-recorded-after-answer", () => {
  const before = { branch_convention: "feat/{slug}", cleanup: { local: true } };

  const recorded = publish.recordRemoteBranchPractice(before, "delete");

  assert.equal(recorded.cleanup.remote_branch, "delete", "the answered practice is written to cleanup.remote_branch");
  assert.equal(recorded.cleanup.local, true, "the other cleanup keys are kept");
  assert.equal(recorded.branch_convention, "feat/{slug}", "the rest of git-config is kept");
  assert.equal(before.cleanup.remote_branch, undefined, "the config passed in is not changed");
});

// Later runs follow the recorded practice without asking.
test("remote-practice-recorded-followed-without-asking", () => {
  const recorded = publish.recordRemoteBranchPractice({ cleanup: { local: true } }, "delete");

  assert.equal(
    publish.remoteBranchAction({ hostDeletesHeadBranches: false, practice: recorded.cleanup.remote_branch }),
    publish.REMOTE_BRANCH_DELETE,
    "a later run follows the recorded practice without asking",
  );
});

// A remote branch the host already removed does not fail clean-up.
test("remote-delete-already-gone", () => {
  const gone = { status: 1, stderr: "error: unable to delete 'feat/unit-a': remote ref does not exist\nerror: failed to push some refs to 'origin'\n" };

  const outcome = publish.remoteBranchDeleteOutcome(gone);

  assert.equal(outcome.ok, true, "a remote ref the host already removed is not a clean-up failure");
  assert.equal(outcome.alreadyGone, true, "the outcome says the branch was already gone, so the report can say so");
});
