import { test } from "node:test";
import assert from "node:assert/strict";

// Scenario cleanup-config: git-config carries cleanup.local, cleanup.remote_branch and a tracker convention, validated by
// the schema, with local on by default.

// git-config schema accepts cleanup.local boolean, cleanup.remote_branch of delete or keep, and a tracker convention
// object, and rejects other remote_branch values.
test("schema-accepts-cleanup", () => {
  assert.fail("placeholder: not implemented");
});

// With no cleanup key in git-config, local clean-up is on; cleanup.local false turns it off.
test("cleanup-local-default-on", () => {
  assert.fail("placeholder: not implemented");
});

// Unknown keys under cleanup are kept when git-config is read and rewritten.
test("cleanup-unknown-keys-kept", () => {
  assert.fail("placeholder: not implemented");
});
