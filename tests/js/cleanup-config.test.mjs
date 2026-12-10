import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { violations } from "./schema-check.mjs";

// Scenario cleanup-config: git-config carries cleanup.local, cleanup.remote_branch and a tracker convention, validated by
// the schema, with local on by default.

// git-config schema accepts cleanup.local boolean, cleanup.remote_branch of delete or keep, and a tracker convention
// object, and rejects other remote_branch values.
test("schema-accepts-cleanup", () => {
  const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/git-config.schema.json", import.meta.url), "utf8"));
  const tracker = { description: "Move the ticket to Done", examples: ["PROJ-1 -> Done"] };

  assert.equal(schema.properties.cleanup?.type, "object", "the schema declares cleanup as an object property");
  assert.deepEqual(violations(schema, { cleanup: { local: true, remote_branch: "delete", tracker_convention: tracker } }), [], "cleanup with local, remote_branch delete and a tracker convention validates");
  assert.deepEqual(violations(schema, { cleanup: { local: false, remote_branch: "keep" } }), [], "cleanup with local false and remote_branch keep validates");
  const badRemote = violations(schema, { cleanup: { remote_branch: "maybe" } });
  assert.ok(badRemote.some((message) => /remote_branch/.test(message)), `the schema rejects remote_branch "maybe", naming it: ${JSON.stringify(badRemote)}`);
  const badLocal = violations(schema, { cleanup: { local: "yes" } });
  assert.ok(badLocal.some((message) => /local/.test(message)), `the schema rejects cleanup.local given as a string, naming it: ${JSON.stringify(badLocal)}`);
  const badTracker = violations(schema, { cleanup: { tracker_convention: "done" } });
  assert.ok(badTracker.some((message) => /tracker_convention/.test(message)), `the schema rejects a tracker convention that is not an object: ${JSON.stringify(badTracker)}`);
});

// With no cleanup key in git-config, local clean-up is on; cleanup.local false turns it off.
test("cleanup-local-default-on", () => {
  assert.fail("placeholder: not implemented");
});

// Unknown keys under cleanup are kept when git-config is read and rewritten.
test("cleanup-unknown-keys-kept", () => {
  assert.fail("placeholder: not implemented");
});
