// A config change the human applied through pb while units were parked holds none of them (live, 2026-12-16: two parked
// publish runs held on a proposal applied before config-known.json existed, and a third kept a stale config refusal after
// its run was accepted). pb status --action settles every run, the open one and each parked one: pins move to the file as
// it stands, the config-changed wait and a kept config hash refusal clear, and a unit held only by that refusal is taken
// up again, all without the human. A hand edit still holds.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { entryFacts } from "../../shared-node/parked.mjs";
import { parkedWait } from "../../shared-node/parked-view.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const written = (object) => `${JSON.stringify(object, null, 2)}\n`;
const BEFORE = { source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake" };
const AFTER = { ...BEFORE, runners: { fake: { ...BEFORE.runners.fake, timeout_seconds: 900 } } };
const PROPOSAL = { n: 1, file: "test-config.json", key: "runners.fake.timeout_seconds", old: null, new: 900, status: "applied" };
const refusalIn = (root) => ({ verb: "unit status", message: `the config hash changed: ${root}/.pairingbuddy/test-config.json is not the file this run opened with. Stop here and tell the human, who can check the file and type pb human accept`, lines: ["pb human accept"], at: "2026-12-16T19:54:22.220Z" });

const parkedRun = (dir, id) => join(dir, ".pairingbuddy", "parked", id, ".pairingbuddy", "run");

// The repo with no unit open and two units parked, pinned at the config before proposal 1: a publish run held by the
// refusal pb unit status kept, and a code run waiting at config-changed. The config is then the given text.
function repoWithParked(config) {
  const repo = makeRepo({ openTask: false, remote: true });
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: repo.dir, encoding: "utf8" }).trim();
  const pin = sha(written(BEFORE));
  const units = [
    { id: "005-t9a", unit: "T9a", held: true, ledger: { kind: "publish", taskType: "publish" }, refusal: refusalIn(repo.dir) },
    { id: "004-t8c", unit: "T8c", held: false, ledger: { needsHuman: { gate: "config-changed", reason: "the config hash changed", seq: 1 } }, refusal: null },
  ];
  for (const { id, unit, held, ledger, refusal } of units) {
    mkdirSync(join(parkedRun(repo.dir, id), "task"), { recursive: true });
    writeLedger(join(parkedRun(repo.dir, id), "task", "ledger.json"), { ...baseLedger({ task: unit }), stage: { name: "intake", status: "done", runId: "r1", attempt: 1 }, configHash: pin, ...ledger });
    writeFileSync(join(parkedRun(repo.dir, id), "unit.json"), JSON.stringify({ unit, branch, base: "main", configHash: pin, tasks: [] }));
    if (refusal !== null) writeFileSync(join(parkedRun(repo.dir, id), "human-wait.json"), JSON.stringify(refusal));
    writeFileSync(join(repo.dir, ".pairingbuddy", "parked", id, "parked.json"), JSON.stringify({ unit, plan: null, branch, kind: "decision", why: "pb handed the human a line only they type", ...(held ? { held } : {}), id, place: Number.parseInt(id, 10) }));
  }
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", ".gitignore"), "*\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "config-proposals.json"), JSON.stringify({ proposals: [PROPOSAL] }));
  writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), config);
  return repo;
}

const ledgerOf = (dir, id) => readLedger(join(parkedRun(dir, id), "task", "ledger.json"));
const entryOf = (dir, id) => ({ ...JSON.parse(readFileSync(join(dir, ".pairingbuddy", "parked", id, "parked.json"), "utf8")), id });

test("pb status --action settles every parked run on a config changed through pb, and their asks clear without the human", () => {
  const repo = repoWithParked(written(AFTER));

  const said = pb(repo, "status", "--action", "--json");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  const now = sha(written(AFTER));
  for (const id of ["005-t9a", "004-t8c"]) {
    assert.equal(ledgerOf(repo.dir, id).configHash, now, `${id}'s run re-pins`);
    assert.equal(JSON.parse(readFileSync(join(parkedRun(repo.dir, id), "unit.json"), "utf8")).configHash, now, `${id}'s unit re-pins`);
    assert.equal(entryFacts(repo.dir, entryOf(repo.dir, id), null).waiting, false, `${id} waits on nobody`);
  }
  assert.equal(ledgerOf(repo.dir, "004-t8c").needsHuman, null);
  assert.equal(existsSync(join(parkedRun(repo.dir, "005-t9a"), "human-wait.json")), false);
  assert.match(JSON.parse(said.stdout).action, /unit switch 00[45]/);
});

// Live, 2026-12-17: a G:type question parked before the rule that answers it existed stayed the human's. At the next task
// boundary pb answers it in the parked copy, so it waits on nobody.
test("pb status --action answers a parked G:type question the current rules settle, and the unit waits on nobody", () => {
  const repo = repoWithParked(written(BEFORE));
  const id = "006-t9b";
  const typeAsk = { seq: 3, gate: "G:type", reason: "the classifier does not report certain", question: { question: "Is that the right type?", options: [{ label: "approve" }] } };
  mkdirSync(join(parkedRun(repo.dir, id), "task"), { recursive: true });
  writeLedger(join(parkedRun(repo.dir, id), "task", "ledger.json"), { ...baseLedger({ task: "Task 9: Fix the export\n\nType: bug_fix" }), stages: [{ name: "intake", status: "done" }], stage: { name: "intake", status: "done", runId: "r1", attempt: 1 }, taskType: "refactoring", needsHuman: typeAsk });
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", id, "parked.json"), JSON.stringify({ unit: "T9b", plan: null, branch: "feat/t9b", kind: "decision", why: "it waits for the human at G:type", id, place: 6 }));

  pb(repo, "status", "--action", "--json");

  const ledger = ledgerOf(repo.dir, id);
  assert.equal(ledger.needsHuman, null);
  assert.equal(ledger.taskType, "bug_fix");
  assert.equal(parkedWait(entryOf(repo.dir, id), ledger), null);
});

test("a hand edit still holds: nothing re-pins and the asks stand", () => {
  const repo = repoWithParked(written({ ...AFTER, source_directory: "src" }));

  pb(repo, "status", "--action", "--json");

  assert.equal(ledgerOf(repo.dir, "004-t8c").needsHuman.gate, "config-changed");
  assert.equal(existsSync(join(parkedRun(repo.dir, "005-t9a"), "human-wait.json")), true);
  assert.equal(entryFacts(repo.dir, entryOf(repo.dir, "005-t9a"), null).waiting, true);
});
