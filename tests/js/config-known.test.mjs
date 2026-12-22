// A config change pb made or the human accepted (pb human config apply, pb human accept, the Accept answer) is recorded
// with its old and new hash in the repo's run/, which stays when a unit is parked. Every place that compares a pinned
// config hash with the file's reads that record through one rule: a hash reached from the pin only by recorded changes is
// known, so no run, open or parked, holds on it; any unrecorded step (a hand edit) still holds.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { knownConfigChange, proposalChanges, recordConfigChange, settleKnownConfig } from "../../shared-node/config-known.mjs";
import { changedConfigs } from "../../shared-node/gates.mjs";
import { ConfigHashChanged, TestRunRefused, readTestConfig } from "../../shared-node/test-run.mjs";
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

test("a config changed by hand that no test run can use is refused as feedback, never a wait on the human", () => {
  const root = repoWith(RAISED);

  assert.throws(() => readTestConfig(root, sha(CONFIG)), TestRunRefused);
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

  test("a test run reads a config changed through pb before the record existed", () => {
    const root = repoWith(written(AFTER));
    writeFileSync(join(root, ".pairingbuddy", "run", "config-proposals.json"), JSON.stringify({ proposals: [applied] }));

    assert.equal(readTestConfig(root, sha(written(BEFORE))).runners.fake.timeout_seconds, 900);
  });
});

// Every run pinned before a known change, open or parked, re-pins to the file as it stands, and an ask that waited only on
// that change clears without the human: the config-changed wait, and a kept refusal whose words are a config hash refusal.
describe("settling a run on a known config", () => {
  const PIN = "a".repeat(64);
  const NOW = "b".repeat(64);
  const GIT_PIN = "c".repeat(64);
  const GIT_NOW = "d".repeat(64);
  const known = (file, pinned, current) => pinned === current || (file === T && pinned === PIN && current === NOW) || (file === G && pinned === GIT_PIN && current === GIT_NOW);
  const current = { [T]: NOW, [G]: GIT_NOW };
  const ledger = (over = {}) => ({ seq: 7, configHash: PIN, gitConfigHash: GIT_PIN, needsHuman: null, ...over });
  const REFUSAL = { verb: "unit status", message: "the config hash changed: /x/.pairingbuddy/test-config.json is not the file this run opened with. Stop here and tell the human, who can check the file and type pb human accept", lines: ["pb human accept"] };

  test("a run pinned before a known change re-pins, with the change recorded as an acceptance", () => {
    const settled = settleKnownConfig({ ledger: ledger(), unit: { configHash: PIN, gitConfigHash: GIT_PIN }, refusal: null, current, known });

    assert.equal(settled.ledger.configHash, NOW);
    assert.equal(settled.ledger.gitConfigHash, GIT_NOW);
    assert.deepEqual(settled.ledger.configAcceptances, [{ oldHash: PIN, newHash: NOW, seq: 8 }]);
    assert.equal(settled.unit.configHash, NOW);
    assert.equal(settled.unit.gitConfigHash, GIT_NOW);
  });

  test("the config-changed wait clears once the change is known", () => {
    const settled = settleKnownConfig({ ledger: ledger({ needsHuman: { gate: "config-changed" } }), unit: null, refusal: null, current, known });

    assert.equal(settled.ledger.needsHuman, null);
  });

  test("a kept config hash refusal clears once the change is known, for every way pb words it", () => {
    for (const message of [REFUSAL.message, `the run stopped for the human: the test settings changed: check and accept them. ${REFUSAL.message}`]) {
      assert.equal(settleKnownConfig({ ledger: ledger(), unit: null, refusal: { ...REFUSAL, message }, current, known }).clearRefusal, true);
    }
  });

  test("an unknown change (a hand edit) holds: nothing re-pins and the asks stand", () => {
    const edited = { [T]: "e".repeat(64), [G]: GIT_PIN };
    const settled = settleKnownConfig({ ledger: ledger({ needsHuman: { gate: "config-changed" } }), unit: { configHash: PIN }, refusal: REFUSAL, current: edited, known });

    assert.equal(settled.ledger, null);
    assert.equal(settled.unit, null);
    assert.equal(settled.clearRefusal, false);
  });

  test("another refusal or another wait is never touched", () => {
    const settled = settleKnownConfig({ ledger: ledger({ configHash: NOW, gitConfigHash: GIT_NOW, needsHuman: { gate: "G:publish" } }), unit: null, refusal: { ...REFUSAL, message: "the tree is dirty" }, current, known });

    assert.equal(settled.ledger, null);
    assert.equal(settled.clearRefusal, false);
  });

  test("a run that pinned no git-config is left without one", () => {
    const { gitConfigHash: _drop, ...noGit } = ledger();
    assert.equal(Object.hasOwn(settleKnownConfig({ ledger: noGit, unit: null, refusal: null, current, known }).ledger, "gitConfigHash"), false);
  });
});
