// A config change pb made or the human accepted (pb human config apply, pb human accept, the Accept answer) is recorded
// with its old and new hash in the repo's run/, which stays when a unit is parked. Every place that compares a pinned
// config hash with the file's reads that record through one rule: a hash reached from the pin only by recorded changes is
// known, so no run, open or parked, holds on it; any unrecorded step (a hand edit) still holds.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { knownConfigChange, proposalChanges, recordConfigChange } from "../../shared-node/config-known.mjs";
import { changedConfigs } from "../../shared-node/gates.mjs";
import { ConfigHashChanged, TestRunRefused, readTestConfig } from "../../shared-node/test-run.mjs";
import { parkRun } from "../../shared-node/parked.mjs";
import { healHumanQueue } from "../../shared-node/question-recovery.mjs";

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

test("a config changed by hand that no test run can use is refused as feedback, never a wait on the human", () => {
  const root = repoWith(RAISED);

  assert.throws(() => readTestConfig(root, sha(CONFIG)), TestRunRefused);
});

test("the gate's config check treats a recorded change as unchanged", () => {
  const root = repoWith(RAISED);
  const pins = { configHash: sha(CONFIG) };
  assert.deepEqual(changedConfigs(pins, root), [T], "an unrecorded change no run can use holds");

  recordConfigChange(root, { file: T, oldHash: sha(CONFIG), newHash: sha(RAISED), how: "applied" });

  assert.deepEqual(changedConfigs(pins, root), []);
});

// The human's own edit of git-config.json is theirs, as their edit of test-config.json is: one that loads is recorded at
// the read, so no gate asks them to accept it; one that does not load still holds.
test("a git-config the human edited by hand that loads is recorded, and no gate holds on it", () => {
  const root = repoWith(CONFIG);
  const edited = JSON.stringify({ pr: { stack_depth: 1 } });
  writeFileSync(join(root, ".pairingbuddy", G), edited);
  const pins = { configHash: sha(CONFIG), gitConfigHash: sha("{}") };

  assert.deepEqual(changedConfigs(pins, root), [], "a hand edit that loads is the human's own");
  assert.equal(knownConfigChange(JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "config-known.json"), "utf8")).changes, G, sha("{}"), sha(edited)), true, "it is recorded");

  writeFileSync(join(root, ".pairingbuddy", G), JSON.stringify({ pr: { stack_depth: "deep" } }));
  assert.deepEqual(changedConfigs(pins, root), [G], "a git-config that does not load holds");
});

test("a test-config the human accepts is recorded, so a parked run pinned at the old hash knows it", () => {
  const root = repoWith(RAISED);

  recordConfigChange(root, { file: T, oldHash: sha(CONFIG), newHash: sha(RAISED), how: "accepted" });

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

// A config change applied through pb before the record existed (live, 2026-12-16: proposal 3 applied hours before
// config-known.json was written) is still known: config-proposals.json keeps every applied change, and walking them back
// from the file as it stands gives each one's old and new hash, as pb human config apply wrote the file.
describe("changes read back from the applied proposals", () => {
  const BEFORE = { runners: { fake: { command: "true" } } };
  const written = (object) => `${JSON.stringify(object, null, 2)}\n`;
  const AFTER = { runners: { fake: { command: "true", timeout_seconds: 900 } } };
  const applied = { n: 1, file: T, key: "runners.fake.timeout_seconds", old: null, new: 900, status: "applied" };

  test("an applied proposal links the file before it to the file after it", () => {
    const changes = proposalChanges([applied], { [T]: written(AFTER) });

    assert.equal(knownConfigChange(changes, T, sha(written(BEFORE)), sha(written(AFTER))), true);
  });

  test("a proposal pending or refused changed nothing", () => {
    for (const status of ["pending", "refused"]) assert.deepEqual(proposalChanges([{ ...applied, status }], { [T]: written(AFTER) }), []);
  });

  test("a hand edit after the proposal is never known: the walk starts from the file as it stands", () => {
    const handEdited = { ...AFTER, default_runner: "fake" };
    const changes = proposalChanges([applied], { [T]: written(handEdited) });

    assert.equal(knownConfigChange(changes, T, sha(written(BEFORE)), sha(written(handEdited))), false);
  });

  test("the walk stops at a key the file no longer holds as the proposal set it", () => {
    const changed = { runners: { fake: { command: "true", timeout_seconds: 30 } } };

    assert.deepEqual(proposalChanges([applied], { [T]: written(changed) }), []);
  });

  test("two applied proposals chain from the oldest pin", () => {
    const second = { n: 2, file: T, key: "runners.fake.command", old: "true", new: "false", status: "applied" };
    const now = { runners: { fake: { command: "false", timeout_seconds: 900 } } };
    const changes = proposalChanges([applied, second], { [T]: written(now) });

    assert.equal(knownConfigChange(changes, T, sha(written(BEFORE)), sha(written(now))), true);
  });

  test("a file that is gone or not JSON gives no change", () => {
    assert.deepEqual(proposalChanges([applied], { [T]: null }), []);
    assert.deepEqual(proposalChanges([applied], { [T]: "{ not json" }), []);
  });

  test("a test run reads a config changed through pb before the record existed, once the heal folded the old proposals in", () => {
    const root = repoWith(written(AFTER));
    writeFileSync(join(root, ".pairingbuddy", "run", "config-proposals.json"), JSON.stringify({ proposals: [applied] }));
    healHumanQueue(root);

    assert.equal(readTestConfig(root, sha(written(BEFORE))).runners.fake.timeout_seconds, 900);
  });
});
