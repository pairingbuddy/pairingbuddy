import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readGitConfig } from "../../shared-node/gitconf.mjs";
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
function rootWithGitConfig(t, gitConfig) {
  const root = mkdtempSync(join(tmpdir(), "cleanup-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".pairingbuddy"));
  writeFileSync(join(root, ".pairingbuddy", "git-config.json"), JSON.stringify(gitConfig));
  return root;
}

test("cleanup-local-default-on", (t) => {
  const root = rootWithGitConfig(t, { remote: "origin" });

  const config = readGitConfig(root);

  assert.equal(config.cleanup?.local, true, "with no cleanup key, local clean-up is on");
});

test("cleanup-local-false-turns-off", (t) => {
  const root = rootWithGitConfig(t, { cleanup: { local: false } });

  const config = readGitConfig(root);

  assert.equal(config.cleanup?.local, false, "cleanup.local false turns local clean-up off");
});

// Unknown keys under cleanup are kept when git-config is read and rewritten.
test("cleanup-unknown-keys-kept", (t) => {
  const tracker = { description: "Move the ticket to Done", future_field: ["a", "b"] };
  const root = rootWithGitConfig(t, { cleanup: { local: false, remote_branch: "keep", tracker_convention: tracker, archive_after_days: 30, notes: { owner: "ops" } } });

  const config = readGitConfig(root);

  assert.deepEqual(
    config.cleanup,
    { local: false, remote_branch: "keep", tracker_convention: tracker, archive_after_days: 30, notes: { owner: "ops" } },
    "unknown keys under cleanup stay as written next to the known ones",
  );
});
