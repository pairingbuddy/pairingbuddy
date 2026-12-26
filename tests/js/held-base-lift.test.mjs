// A hold waits for something, and what a held unit waits for most often comes with its base (live, 2026-12-26: T12c3 was
// held "until the base merge that brings PR 346", the base had held that fix for days, and nothing took the base in or
// lifted the hold). A held unit whose base moved since the hold was set, with a tip its branch does not hold yet, is taken
// up once per hold: pb unit switch takes the base in, and the unit tries again. A new hold waits for the next move.
// Real temp repos with a bare origin, through the real CLI.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { baseLedger, withIntake } from "./ledger-fixture.mjs";

import { env, makeRepo, pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const git = (repo, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const parkedEntry = (repo, id) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "parked", id, "parked.json"), "utf8"));
const switchOf = (action) => action.match(/unit switch ([\w.-]+?)(?=[^\w.-]|$)/)?.[1];
const action = (repo) => {
  const said = pb(repo, "status", "--action");
  assert.equal(said.code, 0, outputOf(said));
  return JSON.parse(said.stdout).action;
};

// A unit with a commit of its own, held for the human with no run open, and its id.
function heldUnit(reason = "waits for the base merge that brings the fix") {
  const repo = makeRepo({ openTask: false, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "held").code, 0);
  writeFileSync(join(repo.dir, "own.txt"), "own\n");
  git(repo, "add", "own.txt");
  git(repo, "commit", "-q", "-m", "own work");
  const parked = pb(repo, "unit", "park", "--hold", reason);
  assert.equal(parked.code, 0, outputOf(parked));
  const id = JSON.parse(parked.stdout).parked;
  assert.equal(typeof id, "string", parked.stdout);
  return { repo, id, branch: parkedEntry(repo, id).branch };
}

const baseMoves = (repo, file) => {
  const tip = pushFromSecondClone(repo, file);
  git(repo, "fetch", "-q", "origin");
  return tip;
};

test("a held unit whose base did not move since the hold stays held for the human", () => {
  const { repo, id } = heldUnit();

  const said = action(repo);

  assert.equal(switchOf(said), undefined, said);
  assert.ok(typeof parkedEntry(repo, id).hold?.baseTip === "string", "the hold records the base tip it was set on");
});

// The take-in runs as pb unit status runs it (a job, as it may run the full suite), named by the switch and by status.
const takeIn = (repo) => {
  const named = action(repo);
  assert.match(named, /unit status/, named);
  assert.match(named, /hold/, named);
  const taken = pb(repo, "unit", "status");
  assert.equal(taken.code, 0, outputOf(taken));
  assert.doesNotMatch(action(repo), /hold was set on/, "once taken in, the step is not named again");
};

test("once the base moves, status --action takes the held unit up, and the base is taken in next", () => {
  const { repo, id, branch } = heldUnit();
  const tip = baseMoves(repo, "fix.txt");

  const said = action(repo);
  assert.equal(switchOf(said), id, said);
  assert.match(said, /base moved since the hold was set/, said);

  const switched = pb(repo, "unit", "switch", id);
  assert.equal(switched.code, 0, outputOf(switched));
  assert.match(JSON.parse(switched.stdout).next, /unit status/);
  takeIn(repo);

  assert.equal(git(repo, "branch", "--show-current"), branch);
  assert.equal(execFileSync("git", ["merge-base", "--is-ancestor", tip, "HEAD"], { cwd: repo.dir, env: env() }).length, 0, "the base's tip is in the branch");
  assert.ok(existsSync(join(repo.dir, "fix.txt")), "what the base brought is in the tree");
  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "parked", id)), false, "the hold is lifted: the unit is open again");
});

test("held again after that try, the unit waits for the next move of its base, never taken up twice on one", () => {
  const { repo, id } = heldUnit();
  baseMoves(repo, "fix.txt");
  assert.equal(pb(repo, "unit", "switch", id).code, 0);
  takeIn(repo);
  const again = pb(repo, "unit", "park", "--hold", "still waits");
  assert.equal(again.code, 0, outputOf(again));
  const id2 = JSON.parse(again.stdout).parked;

  assert.equal(switchOf(action(repo)), undefined);

  baseMoves(repo, "fix2.txt");
  assert.equal(switchOf(action(repo)), id2);
});

// T12c3's shape: its code run stopped on a red suite the base's fix makes green, and the session held it for that fix.
test("a held decision whose run stopped is released with its stop cleared, and its base taken in", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "held").code, 0);
  writeFileSync(join(repo.dir, "own.txt"), "own\n");
  git(repo, "add", "own.txt");
  git(repo, "commit", "-q", "-m", "own work");
  const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  mkdirSync(dirname(ledgerPath), { recursive: true });
  writeLedger(ledgerPath, withIntake({ ...baseLedger({ task: "Task C" }), configHash: unit.configHash, stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stop: { code: "tests-red", reason: "tests-red: the full suite fails", seq: 3 } }));
  const parked = pb(repo, "unit", "park", "--hold", "waits for the base merge that brings the fix");
  assert.equal(parked.code, 0, outputOf(parked));
  const id = JSON.parse(parked.stdout).parked;
  assert.equal(parkedEntry(repo, id).kind, "decision");
  const tip = baseMoves(repo, "fix.txt");

  assert.equal(switchOf(action(repo)), id);
  const switched = pb(repo, "unit", "switch", id);

  assert.equal(switched.code, 0, outputOf(switched));
  assert.equal(readLedger(ledgerPath).stop, null, "the stop the hold waited past is cleared");
  takeIn(repo);
  assert.equal(execFileSync("git", ["merge-base", "--is-ancestor", tip, "HEAD"], { cwd: repo.dir, env: env() }).length, 0);
  assert.doesNotMatch(action(repo), /pb-questions|unit switch/);
});

test("a hold set on a unit already parked records the base tip, and lifts the same way once the base moves", () => {
  const { repo, id } = heldUnit();
  const rehold = pb(repo, "unit", "park", id, "--hold", "another reason");
  assert.equal(rehold.code, 0, outputOf(rehold));
  const tip = git(repo, "rev-parse", "refs/remotes/origin/main");
  assert.equal(parkedEntry(repo, id).hold.baseTip, tip);

  assert.equal(switchOf(action(repo)), undefined);
  baseMoves(repo, "fix.txt");
  assert.equal(switchOf(action(repo)), id);
});
