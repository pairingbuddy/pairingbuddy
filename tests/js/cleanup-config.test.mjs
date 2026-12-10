import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readGitConfig } from "../../shared-node/gitconf.mjs";
import { violations } from "./schema-check.mjs";

const readSchema = () => JSON.parse(readFileSync(new URL("../../contracts/schemas/git-config.schema.json", import.meta.url), "utf8"));

// Scenario cleanup-config: git-config carries cleanup.local, cleanup.remote_branch and a tracker convention, validated by
// the schema, with local on by default.

// git-config schema accepts cleanup.local boolean, cleanup.remote_branch of delete or keep, and a tracker convention
// object, and rejects other remote_branch values.
test("schema-accepts-cleanup", () => {
  const schema = readSchema();
  const tracker_convention = { description: "Move the ticket to Done", examples: ["PROJ-1"] };

  const withDelete = violations(schema, { cleanup: { local: true, remote_branch: "delete", tracker_convention } });
  const withKeep = violations(schema, { cleanup: { local: true, remote_branch: "keep", tracker_convention } });

  assert.deepEqual(withDelete, [], "local, remote_branch delete and a tracker convention are accepted");
  assert.deepEqual(withKeep, [], "local, remote_branch keep and a tracker convention are accepted");
});

test("schema-rejects-cleanup-remote-branch-other-value", () => {
  const schema = readSchema();

  const bad = violations(schema, { cleanup: { remote_branch: "archive" } });

  assert.equal(bad.length, 1, `the schema rejects remote_branch "archive": ${JSON.stringify(bad)}`);
  assert.match(bad[0], /remote_branch/, "the rejection names remote_branch");
  assert.deepEqual(violations(schema, { cleanup: { remote_branch: "delete" } }), [], "delete is accepted");
  assert.deepEqual(violations(schema, { cleanup: { remote_branch: "keep" } }), [], "keep is accepted");
});

test("schema-rejects-cleanup-local-string", () => {
  const schema = readSchema();

  const bad = violations(schema, { cleanup: { local: "false" } });

  assert.equal(bad.length, 1, `the schema rejects cleanup.local "false" as a string: ${JSON.stringify(bad)}`);
  assert.match(bad[0], /local/, "the rejection names local");
  assert.deepEqual(violations(schema, { cleanup: { local: false } }), [], "a boolean false is accepted");
  assert.deepEqual(violations(schema, { cleanup: { local: true } }), [], "a boolean true is accepted");
});

test("schema-rejects-cleanup-tracker-convention-string", () => {
  const schema = readSchema();

  const bad = violations(schema, { cleanup: { tracker_convention: "close the ticket" } });

  assert.equal(bad.length, 1, `the schema rejects tracker_convention as a string: ${JSON.stringify(bad)}`);
  assert.match(bad[0], /tracker_convention/, "the rejection names tracker_convention");
  assert.deepEqual(
    violations(schema, { cleanup: { tracker_convention: { description: "Move the ticket to Done", examples: ["PROJ-1"] } } }),
    [],
    "a tracker convention object is accepted",
  );
});

// With no cleanup key in git-config, local clean-up is on; cleanup.local false turns it off.
test("cleanup-local-default-on", () => {
  const root = mkdtempSync(join(tmpdir(), "cleanup-config-"));
  try {
    mkdirSync(join(root, ".pairingbuddy"));
    writeFileSync(join(root, ".pairingbuddy", "git-config.json"), JSON.stringify({}));

    const config = readGitConfig(root);

    assert.strictEqual(config.cleanup.local, true, "a git-config with no cleanup key reads cleanup.local as on");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("cleanup-local-false-turns-off", () => {
  const root = mkdtempSync(join(tmpdir(), "cleanup-config-"));
  try {
    mkdirSync(join(root, ".pairingbuddy"));
    writeFileSync(join(root, ".pairingbuddy", "git-config.json"), JSON.stringify({ cleanup: { local: false } }));

    const config = readGitConfig(root);

    assert.strictEqual(config.cleanup.local, false, "cleanup.local false reads as off, not replaced by the default");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Unknown keys under cleanup are kept when git-config is read and rewritten.
test("cleanup-unknown-keys-kept", () => {
  const root = mkdtempSync(join(tmpdir(), "cleanup-config-"));
  try {
    mkdirSync(join(root, ".pairingbuddy"));
    writeFileSync(
      join(root, ".pairingbuddy", "git-config.json"),
      JSON.stringify({ cleanup: { local: true, remote_branch: "delete", future_key: "kept" } }),
    );

    const config = readGitConfig(root);

    assert.strictEqual(config.cleanup.future_key, "kept", "an unknown key under cleanup is kept when git-config is read");
    assert.strictEqual(config.cleanup.remote_branch, "delete", "the known remote_branch value is kept beside it");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
