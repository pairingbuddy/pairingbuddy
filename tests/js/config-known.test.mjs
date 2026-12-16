// A config change pb made or the human accepted (pb human config apply, pb human accept, the Accept answer) is recorded
// with its old and new hash in the repo's run/, which stays when a unit is parked. Every place that compares a pinned
// config hash with the file's reads that record through one rule: a hash reached from the pin only by recorded changes is
// known, so no run, open or parked, holds on it; any unrecorded step (a hand edit) still holds.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { knownConfigChange, recordConfigChange } from "../../shared-node/config-known.mjs";
import { changedConfigs } from "../../shared-node/gates.mjs";
import { ConfigHashChanged, readTestConfig } from "../../shared-node/test-run.mjs";
import { acceptConfigInUnit } from "../../shared-node/unit-files.mjs";
import { parkRun } from "../../shared-node/parked.mjs";

const T = "test-config.json";
const G = "git-config.json";

test("the same hash is known, with nothing recorded", () => {
  assert.equal(knownConfigChange([], T, "a", "a"), true);
});

test("an unrecorded change is not known", () => {
  assert.equal(knownConfigChange([], T, "a", "b"), false);
});

test("a chain of recorded changes from the pin is known", () => {
  const changes = [{ file: T, oldHash: "a", newHash: "b" }, { file: T, oldHash: "b", newHash: "c" }];
  assert.equal(knownConfigChange(changes, T, "a", "c"), true);
});

test("a chain that does not start at the pin is not known: a hand edit came first", () => {
  const changes = [{ file: T, oldHash: "x", newHash: "c" }];
  assert.equal(knownConfigChange(changes, T, "a", "c"), false);
});

test("another file's recorded change does not count", () => {
  assert.equal(knownConfigChange([{ file: G, oldHash: "a", newHash: "b" }], T, "a", "b"), false);
});

test("a cycle in the record ends the search", () => {
  const changes = [{ file: T, oldHash: "a", newHash: "b" }, { file: T, oldHash: "b", newHash: "a" }];
  assert.equal(knownConfigChange(changes, T, "a", "z"), false);
});

const sha = (text) => createHash("sha256").update(text).digest("hex");
const CONFIG = JSON.stringify({ runners: { fake: { command: "true", timeout_seconds: 10 } } });
const RAISED = JSON.stringify({ runners: { fake: { command: "true", timeout_seconds: 60 } } });

function repoWith(text) {
  const root = mkdtempSync(join(tmpdir(), "config-known-"));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", T), text);
  return root;
}

test("a test run reads a config reached by a recorded change from its pin", () => {
  const root = repoWith(RAISED);
  recordConfigChange(root, { file: T, oldHash: sha(CONFIG), newHash: sha(RAISED), how: "applied" });

  assert.equal(readTestConfig(root, sha(CONFIG)).runners.fake.timeout_seconds, 60);
});

test("a test run still refuses a config changed by hand", () => {
  const root = repoWith(RAISED);

  assert.throws(() => readTestConfig(root, sha(CONFIG)), ConfigHashChanged);
});

test("the gate's and publish's config check treat a recorded change as unchanged, for either file", () => {
  const root = repoWith(RAISED);
  writeFileSync(join(root, ".pairingbuddy", G), "{}");
  const pins = { configHash: sha(CONFIG), gitConfigHash: sha("{ }") };
  assert.deepEqual(changedConfigs(pins, root), [T, G], "unrecorded changes hold");

  recordConfigChange(root, { file: T, oldHash: sha(CONFIG), newHash: sha(RAISED), how: "applied" });
  recordConfigChange(root, { file: G, oldHash: sha("{ }"), newHash: sha("{}"), how: "applied" });

  assert.deepEqual(changedConfigs(pins, root), []);
});

test("a test-config the human accepts is recorded, so a parked run pinned at the old hash knows it", () => {
  const root = repoWith(RAISED);

  acceptConfigInUnit(root, { oldHash: sha(CONFIG), newHash: sha(RAISED), seq: 3 });

  assert.deepEqual(changedConfigs({ configHash: sha(CONFIG) }, root), []);
});

test("the record stays with the repo when the open unit is parked, so every unit reads it", () => {
  const root = repoWith(RAISED);
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), "{}");
  recordConfigChange(root, { file: T, oldHash: sha(CONFIG), newHash: sha(RAISED), how: "applied" });

  parkRun(root, { unit: "T8c", kind: "decision" });

  assert.equal(existsSync(join(root, ".pairingbuddy", "run", "unit.json")), false, "the unit's own files moved");
  assert.deepEqual(changedConfigs({ configHash: sha(CONFIG) }, root), []);
});
