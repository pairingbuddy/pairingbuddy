import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { violations } from "./schema-check.mjs";

// Scenario cleanup-config: git-config carries cleanup.local, cleanup.remote_branch and a tracker convention, validated by
// the schema, with local on by default.

// git-config schema accepts cleanup.local boolean, cleanup.remote_branch of delete or keep, and a tracker convention
// object, and rejects other remote_branch values.
const gitConfigSchema = () => JSON.parse(readFileSync(new URL("../../contracts/schemas/git-config.schema.json", import.meta.url), "utf8"));

test("schema-accepts-cleanup", () => {
  const schema = gitConfigSchema();
  const tracker = { description: "Move the ticket to Done", examples: ["PROJ-1 -> Done"] };

  assert.deepEqual(violations(schema, { cleanup: { local: true, remote_branch: "delete", tracker_convention: tracker } }), [], "cleanup with local, remote_branch delete and a tracker convention validates");
  assert.deepEqual(violations(schema, { cleanup: { local: false, remote_branch: "keep" } }), [], "cleanup with local false and remote_branch keep validates");
});

test("schema-rejects-cleanup-remote-branch-other-value", () => {
  assert.deepEqual(
    violations(gitConfigSchema(), { cleanup: { remote_branch: "maybe" } }),
    ['$.cleanup.remote_branch: "maybe" is not one of delete|keep'],
    "the schema rejects remote_branch maybe",
  );
});

test("schema-rejects-cleanup-local-string", () => {
  assert.deepEqual(
    violations(gitConfigSchema(), { cleanup: { local: "yes" } }),
    ["$.cleanup.local: expected boolean, got string"],
    "the schema rejects cleanup.local given as a string",
  );
});

test("schema-rejects-cleanup-tracker-convention-string", () => {
  assert.deepEqual(
    violations(gitConfigSchema(), { cleanup: { tracker_convention: "done" } }),
    ["$.cleanup.tracker_convention: expected object, got string"],
    "the schema rejects a tracker convention that is not an object",
  );
});

// With no cleanup key in git-config, local clean-up is on; cleanup.local false turns it off.
test("cleanup-local-default-on", () => {
  assert.fail("placeholder: not implemented");
});

// Unknown keys under cleanup are kept when git-config is read and rewritten.
test("cleanup-unknown-keys-kept", () => {
  assert.fail("placeholder: not implemented");
});
