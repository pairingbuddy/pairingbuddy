// A stall (the session stopped with no human while the next step was its own) reads as the question waiting on the human,
// so STATUS, the band and the alert say WAITING FOR YOU until the run moves past it.
import { test } from "node:test";
import assert from "node:assert/strict";

import { BETWEEN_UNITS, GO_ON_LINE, STALL_GATE, unitStallKey, withStall } from "../../shared-node/stall.mjs";

const PUBLISH_ACTION = "Every stage and gate is done and G:publish is approved. Run node /x/cli/pb.mjs publish.";

test("a stall the ledger recorded at its last write is the question waiting on the human", () => {
  const ledger = { seq: 7, stop: null, needsHuman: null, stalls: [{ action: PUBLISH_ACTION, at: "2026-11-30T01:00:00.000Z", session: "s-1", seq: 7 }] };

  const { needsHuman } = withStall(ledger);

  assert.equal(needsHuman.gate, STALL_GATE);
  assert.match(needsHuman.why, /stalled at: pb publish/);
  assert.deepEqual(needsHuman.options, [GO_ON_LINE]);
  assert.equal(needsHuman.detail, PUBLISH_ACTION);
});

test("once the run writes its ledger again it has moved past the stall, which no longer waits on the human", () => {
  const ledger = { seq: 8, stop: null, needsHuman: null, stalls: [{ action: PUBLISH_ACTION, at: "2026-11-30T01:00:00.000Z", session: "s-1", seq: 7 }] };

  assert.equal(withStall(ledger).needsHuman, null);
});

test("a stall on a workflow names the step by its plain name", () => {
  const action = 'Start the workflow pairingbuddy:pr-draft by name with the args {"attempt":2}.';
  const ledger = { seq: 3, stop: null, needsHuman: null, stalls: [{ action, at: "2026-11-30T01:00:00.000Z", session: "s-1", seq: 3 }] };

  assert.match(withStall(ledger).needsHuman.why, /stalled at: write the pull request/);
});

// A unit open with no run has no ledger, so its stall is kept in run/stall.json, under the unit's place when it stopped.
const UNIT = { branch: "feat/x", tasks: [{ title: "Task 1" }] };
const unitStall = (unit) => ({ action: "A unit is open with no run. Run pb status --action.", at: "2026-11-30T01:00:00.000Z", session: "s-1", unit: unitStallKey(unit) });

test("with no run, a stall kept for the open unit where it still is waits on the human", () => {
  const { needsHuman } = withStall(undefined, { unitStall: unitStall(UNIT), unitFile: UNIT });

  assert.equal(needsHuman.gate, STALL_GATE);
  assert.match(needsHuman.why, /stalled at: pb status/);
});

test("a unit's stall clears once the unit moves on: a task recorded, another unit, or none open", () => {
  const stall = unitStall(UNIT);

  assert.equal(withStall(undefined, { unitStall: stall, unitFile: { ...UNIT, tasks: [...UNIT.tasks, { title: "Task 2" }] } }), undefined);
  assert.equal(withStall(undefined, { unitStall: stall, unitFile: { ...UNIT, branch: "feat/y" } }), undefined);
  assert.equal(withStall(undefined, { unitStall: stall, unitFile: undefined }), undefined);
});

test("once a run is open its ledger says what waits, not the unit's stall from before it opened", () => {
  const ledger = { seq: 1, stop: null, needsHuman: null };

  assert.equal(withStall(ledger, { unitStall: unitStall(UNIT), unitFile: UNIT }).needsHuman, null);
});

// pb status names a stall too, so a session or a human asking what is next hears that the run sat on a step with nobody to answer.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../../cli/pb.mjs", import.meta.url));

function unitOnlyRepo(unit, stall) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-stall-")));
  for (const args of [["init", "-q", "-b", "main"], ["config", "user.email", "t@example.com"], ["config", "user.name", "T"], ["config", "commit.gpgsign", "false"], ["commit", "-q", "--allow-empty", "-m", "init"], ["checkout", "-q", "-b", unit.branch]]) {
    assert.equal(spawnSync("git", args, { cwd: dir }).status, 0);
  }
  mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify(unit));
  if (stall) writeFileSync(join(dir, ".pairingbuddy", "run", "stall.json"), JSON.stringify(stall));
  return dir;
}

test("with a unit open and no run, pb status --action names the stall kept for the unit", () => {
  const unit = { branch: "feat/x", base: "main", baseSha: "abc", tasks: [], commits: [] };
  const dir = unitOnlyRepo(unit, unitStall(unit));

  const out = spawnSync("node", [CLI, "status", "--action"], { cwd: dir, encoding: "utf8" });
  const said = JSON.parse(out.stdout);

  assert.equal(said.run, null);
  assert.equal(said.stall?.step, "pb status");
  assert.match(said.stall?.what, /Tell it to go on, or say why it should not\./);
});

test("with a run open, pb status names the stall its ledger recorded at its last write", async () => {
  const { updateLedger } = await import("../../shared-node/ledger.mjs");
  const unit = { branch: "feat/run", base: "main", baseSha: "abc", tasks: [], commits: [] };
  const dir = unitOnlyRepo(unit, null);
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), JSON.stringify({ runners: { pytest: { command: "pytest", test_directory: "tests", run_args: [] } }, default_runner: "pytest" }));
  assert.equal(spawnSync("node", [CLI, "run", "open", "--kind", "code"], { cwd: dir, encoding: "utf8" }).status, 0);
  const ledgerPath = join(dir, ".pairingbuddy", "run", "task", "ledger.json");
  updateLedger(ledgerPath, (ledger) => ({ ...ledger, stalls: [{ action: PUBLISH_ACTION, at: "2026-11-30T01:00:00.000Z", session: "s-1", seq: ledger.seq + 1 }] }));

  const said = JSON.parse(spawnSync("node", [CLI, "status", "--json"], { cwd: dir, encoding: "utf8" }).stdout);

  assert.equal(said.stall?.step, "pb publish");
});

test("opening a run clears the stall kept for the unit, so a run closed with no task recorded cannot bring it back", () => {
  const unit = { branch: "feat/open", base: "main", baseSha: "abc", tasks: [], commits: [] };
  const dir = unitOnlyRepo(unit, unitStall(unit));
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), JSON.stringify({ runners: { pytest: { command: "pytest", test_directory: "tests", run_args: [] } }, default_runner: "pytest" }));

  const opened = spawnSync("node", [CLI, "run", "open", "--kind", "code"], { cwd: dir, encoding: "utf8" });

  assert.equal(opened.status, 0, opened.stderr);
  assert.equal(existsSync(join(dir, ".pairingbuddy", "run", "stall.json")), false);
});

// After a publish no unit is open: a stall there is kept as between units, named by what the session was to do.
const NEXT_UNIT_ACTION = 'The unit is published and the plan has tasks left: open the next unit. Run node /x/cli/pb.mjs plan next docs/plan.md, then open the run for its next task, "Task 2: Two", as it says, and go on with the plan.';

test("a stall between units waits on the human and names the step as opening the next unit", () => {
  const stall = { action: NEXT_UNIT_ACTION, at: "2026-11-30T01:00:00.000Z", session: "s-1", unit: BETWEEN_UNITS };

  const { needsHuman } = withStall(undefined, { unitStall: stall, unitFile: undefined });

  assert.equal(needsHuman.gate, STALL_GATE);
  assert.match(needsHuman.why, /stalled at: open the next unit$/);
});

test("with no unit open, after a publish, pb status --action names the stall kept between units", () => {
  const dir = unitOnlyRepo({ branch: "feat/x" }, { action: NEXT_UNIT_ACTION, at: "2026-11-30T01:00:00.000Z", session: "s-1", unit: BETWEEN_UNITS });
  rmSync(join(dir, ".pairingbuddy", "run", "unit.json"));

  const out = spawnSync("node", [CLI, "status", "--action"], { cwd: dir, encoding: "utf8" });
  const said = JSON.parse(out.stdout);

  assert.equal(said.run, null);
  assert.equal(said.stall?.step, "open the next unit");
});
