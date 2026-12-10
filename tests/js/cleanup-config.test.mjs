import { test } from "node:test";
import assert from "node:assert/strict";

// Scenario cleanup-config: git-config carries cleanup.local, cleanup.remote_branch and a tracker convention, validated by
// the schema, with local on by default.

// git-config schema accepts cleanup.local boolean, cleanup.remote_branch of delete or keep, and a tracker convention
// object, and rejects other remote_branch values.
test("schema-accepts-cleanup", () => {
  assert.fail("not implemented: schema-accepts-cleanup");
});

test("schema-rejects-cleanup-remote-branch-other-value", () => {
  assert.fail("not implemented: schema-rejects-cleanup-remote-branch-other-value");
});

test("schema-rejects-cleanup-local-string", () => {
  assert.fail("not implemented: schema-rejects-cleanup-local-string");
});

test("schema-rejects-cleanup-tracker-convention-string", () => {
  assert.fail("not implemented: schema-rejects-cleanup-tracker-convention-string");
});

// With no cleanup key in git-config, local clean-up is on; cleanup.local false turns it off.
test("cleanup-local-default-on", () => {
  assert.fail("not implemented: cleanup-local-default-on");
});

test("cleanup-local-false-turns-off", () => {
  assert.fail("not implemented: cleanup-local-false-turns-off");
});

// Unknown keys under cleanup are kept when git-config is read and rewritten.
test("cleanup-unknown-keys-kept", () => {
  assert.fail("not implemented: cleanup-unknown-keys-kept");
});
