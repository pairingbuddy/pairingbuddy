import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { recordRemoteBranchPractice, remoteBranchAction, remoteBranchDeleteOutcome } from "../../shared-node/publish.mjs";
import { cleanUpMergedUnit } from "./cleanup-cli-fixture.mjs";
import { remoteRef } from "./publishable-unit-fixture.mjs";

// Scenario remote-branch-practice: a remote branch is deleted only when the recorded practice says so, and never when the
// host already deletes head branches on merge.

// When the host deletes head branches on merge, pb issues no remote delete whatever cleanup.remote_branch says.
test("host-auto-deletes-no-action", () => {
  const withDelete = remoteBranchAction({ hostDeletesHeadBranches: true, practice: "delete" });
  const withKeep = remoteBranchAction({ hostDeletesHeadBranches: true, practice: "keep" });
  const withNoPractice = remoteBranchAction({ hostDeletesHeadBranches: true, practice: undefined });

  assert.equal(withDelete, "none", "practice delete");
  assert.equal(withKeep, "none", "practice keep");
  assert.equal(withNoPractice, "none", "no practice recorded");
});

// With host auto-delete off and cleanup.remote_branch delete, pb deletes the unit's remote branch.
test("remote-delete-recorded", () => {
  const action = remoteBranchAction({ hostDeletesHeadBranches: false, practice: "delete" });

  assert.equal(action, "delete", "host auto-delete off and recorded practice delete deletes the remote branch");
});

// With cleanup.remote_branch keep, the remote branch is left.
test("remote-keep-recorded", () => {
  const action = remoteBranchAction({ hostDeletesHeadBranches: false, practice: "keep" });

  assert.equal(action, "none", "host auto-delete off and recorded practice keep leaves the remote branch");
});

// With no recorded practice and host auto-delete off, bootstrap reports the practice as unknown to be identified from the
// repo or asked once; nothing is deleted meanwhile.
test("remote-practice-unrecorded-asks-once", () => {
  const unrecorded = remoteBranchAction({ hostDeletesHeadBranches: false, practice: undefined });
  const afterDelete = remoteBranchAction({ hostDeletesHeadBranches: false, practice: recordRemoteBranchPractice({}, "delete").cleanup.remote_branch });
  const afterKeep = remoteBranchAction({ hostDeletesHeadBranches: false, practice: recordRemoteBranchPractice({}, "keep").cleanup.remote_branch });

  assert.equal(unrecorded, "ask", "no recorded practice and host auto-delete off asks");
  assert.notEqual(afterDelete, "ask", "after recording delete it does not ask again");
  assert.notEqual(afterKeep, "ask", "after recording keep it does not ask again");
});

// Recording the identified or answered practice writes cleanup.remote_branch to git-config and later runs follow it
// without asking.
test("remote-practice-recorded-after-answer", () => {
  const gitConfig = { pr: { base_branch: "main" } };

  const recordedDelete = recordRemoteBranchPractice(gitConfig, "delete");
  const recordedKeep = recordRemoteBranchPractice(gitConfig, "keep");

  assert.equal(recordedDelete.cleanup.remote_branch, "delete", "the answered delete practice is written to cleanup.remote_branch");
  assert.equal(recordedKeep.cleanup.remote_branch, "keep", "the answered keep practice is written to cleanup.remote_branch");
  assert.equal(recordedDelete.pr.base_branch, "main", "the rest of git-config is kept");
  assert.equal(gitConfig.cleanup, undefined, "the passed config is left unchanged");
});

// Later runs follow the recorded practice without asking.
test("remote-practice-recorded-followed-without-asking", () => {
  const recordedDelete = recordRemoteBranchPractice({ pr: { base_branch: "main" } }, "delete");
  const recordedKeep = recordRemoteBranchPractice({ pr: { base_branch: "main" } }, "keep");

  const afterDelete = remoteBranchAction({ hostDeletesHeadBranches: false, practice: recordedDelete.cleanup.remote_branch });
  const afterKeep = remoteBranchAction({ hostDeletesHeadBranches: false, practice: recordedKeep.cleanup.remote_branch });

  assert.equal(afterDelete, "delete", "a recorded delete practice is followed without asking");
  assert.equal(afterKeep, "none", "a recorded keep practice is followed without asking");
  assert.notEqual(afterDelete, "ask", "a recorded delete practice never asks again");
  assert.notEqual(afterKeep, "ask", "a recorded keep practice never asks again");
});

// A remote branch the host already removed does not fail clean-up.
test("remote-delete-already-gone", () => {
  const alreadyGone = remoteBranchDeleteOutcome({ status: 1, stderr: "error: unable to delete 'unit': remote ref does not exist" });
  const deleted = remoteBranchDeleteOutcome({ status: 0, stderr: "" });
  const realFailure = remoteBranchDeleteOutcome({ status: 1, stderr: "fatal: could not read from remote repository" });

  assert.deepEqual(alreadyGone, { ok: true, alreadyGone: true }, "a branch the host already removed does not fail clean-up");
  assert.deepEqual(deleted, { ok: true, alreadyGone: false }, "a delete that worked is not reported as already gone");
  assert.equal(realFailure.ok, false, "any other delete failure still fails clean-up");
});

// Through the CLI: pb unit cleanup follows the recorded practice against the unit's real remote branch.

test("cli-remote-delete-recorded-deletes-remote-branch", () => {
  const { repo, branch, result, out } = cleanUpMergedUnit({ cleanup: { remote_branch: "delete" } });

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(out.result, "cleaned", `the unit is cleaned, stdout ${result.stdout}`);
  assert.equal(out.remote.action, "delete", "the result reports the remote branch as deleted");
  assert.equal(remoteRef(repo, `refs/heads/${branch}`), null, "the unit's remote branch is gone");
});

test("cli-host-auto-delete-leaves-remote-branch-alone", () => {
  const { repo, branch, gh, result, out } = cleanUpMergedUnit({ cleanup: { remote_branch: "delete" }, hostDeletes: true });

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(out.result, "cleaned", `the unit is cleaned, stdout ${result.stdout}`);
  assert.equal(out.remote.action, "none", "the host deletes head branches, so pb does nothing on the remote");
  assert.notEqual(remoteRef(repo, `refs/heads/${branch}`), null, "pb issued no remote delete, whatever the recorded practice says");
  assert.equal(gh.calls().some(({ argv }) => argv[0] === "pr" && argv[1] === "edit"), false, "no PR was retargeted");
});

test("cli-remote-keep-recorded-leaves-remote-branch", () => {
  const { repo, branch, result, out } = cleanUpMergedUnit({ cleanup: { remote_branch: "keep" } });

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(out.result, "cleaned", `the unit is cleaned, stdout ${result.stdout}`);
  assert.equal(out.remote.action, "none", "the recorded practice is keep");
  assert.notEqual(remoteRef(repo, `refs/heads/${branch}`), null, "the remote branch is left");
});

test("cli-remote-practice-unrecorded-asks-and-deletes-nothing", () => {
  const { repo, branch, result, out } = cleanUpMergedUnit();

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(out.result, "cleaned", `the local clean-up still runs, stdout ${result.stdout}`);
  assert.equal(out.remote.action, "ask", "with no recorded practice the result tells the session to identify it or ask once");
  assert.notEqual(remoteRef(repo, `refs/heads/${branch}`), null, "nothing is deleted on the remote meanwhile");
});
