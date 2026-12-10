import { test } from "node:test";
import assert from "node:assert/strict";

// Scenario remote-branch-practice: a remote branch is deleted only when the recorded practice says so, and never when the
// host already deletes head branches on merge.

// When the host deletes head branches on merge, pb issues no remote delete whatever cleanup.remote_branch says.
test("host-auto-deletes-no-action", () => {
  assert.fail("not implemented: host-auto-deletes-no-action");
});

// With host auto-delete off and cleanup.remote_branch delete, pb deletes the unit's remote branch.
test("remote-delete-recorded", () => {
  assert.fail("not implemented: remote-delete-recorded");
});

// With cleanup.remote_branch keep, the remote branch is left.
test("remote-keep-recorded", () => {
  assert.fail("not implemented: remote-keep-recorded");
});

// With no recorded practice and host auto-delete off, bootstrap reports the practice as unknown to be identified from the
// repo or asked once; nothing is deleted meanwhile.
test("remote-practice-unrecorded-asks-once", () => {
  assert.fail("not implemented: remote-practice-unrecorded-asks-once");
});

// Recording the identified or answered practice writes cleanup.remote_branch to git-config and later runs follow it
// without asking.
test("remote-practice-recorded-after-answer", () => {
  assert.fail("not implemented: remote-practice-recorded-after-answer");
});

// Later runs follow the recorded practice without asking.
test("remote-practice-recorded-followed-without-asking", () => {
  assert.fail("not implemented: remote-practice-recorded-followed-without-asking");
});

// A remote branch the host already removed does not fail clean-up.
test("remote-delete-already-gone", () => {
  assert.fail("not implemented: remote-delete-already-gone");
});
