// Every unit pb parks has an answer the human can give it, and what pb shows of the park names that answer. A unit pb set
// aside for its own failure (a loop, a crash, a refusal) has no stop and no question in its run, and still takes go-on:
// the human brings it back into the queue, and pb takes it up at the next task boundary.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { updateLedger } from "../../shared-node/ledger.mjs";
import { ANSWER_NAMES, parkedAnswers, parkedWait } from "../../shared-node/parked-view.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const GATE_QUESTION = { seq: 1, gate: "G:review", reason: "a finding needs a call", question: { question: "Go on?", options: [{ label: "approve" }, { label: "redo" }, { label: "stop" }] } };
const ledgerWith = (over = {}) => ({ stop: null, needsHuman: null, ...over });
const LOOP_WHY = "pb named the same step 3 times and the run did not move (run pb unit status)";

// Every parked kind pb writes (cli/pb.mjs parkOpenUnit, shared-node/parked.mjs queueHumanTask), in each state it can be in.
const CASES = [
  { name: "publish waiting for its approval", entry: { kind: "publish" }, ledger: ledgerWith({ needsHuman: { gate: "G:publish", question: { question: "Publish?" } } }) },
  { name: "publish already answered", entry: { kind: "publish" }, ledger: ledgerWith() },
  { name: "decision at a gate question", entry: { kind: "decision" }, ledger: ledgerWith({ needsHuman: GATE_QUESTION }) },
  { name: "decision on a stopped run", entry: { kind: "decision" }, ledger: ledgerWith({ stop: { reason: "step-failed: x", code: "step-failed" } }) },
  { name: "decision pb held with no stop and no question", entry: { kind: "decision", held: true, why: LOOP_WHY }, ledger: ledgerWith() },
  { name: "pb's own failure, retries left", entry: { kind: "decision", held: true, selfFault: true, autoRetries: 0, why: LOOP_WHY }, ledger: ledgerWith() },
  { name: "pb's own failure, retries spent", entry: { kind: "decision", held: true, selfFault: true, autoRetries: 2, why: LOOP_WHY }, ledger: ledgerWith() },
  { name: "decision with no run left", entry: { kind: "decision", held: true, why: LOOP_WHY }, ledger: null },
  { name: "human task", entry: { kind: "human-task", branch: null, why: 'its first task, "Sign off", is a human task' }, ledger: null },
  { name: "set aside", entry: { kind: "aside" }, ledger: ledgerWith() },
];

for (const { name, entry, ledger } of CASES) {
  test(`a parked unit (${name}) has an answer, and what pb asks names it`, () => {
    const full = { id: "001-export", unit: "Export", ...entry };

    const answers = parkedAnswers(full, ledger);
    const wait = parkedWait(full, ledger);

    assert.ok(answers.length > 0, "no answer applies");
    for (const answer of wait === null ? [] : answers) {
      const named = ANSWER_NAMES[answer] ?? answer;
      assert.ok(wait.options.includes(named) || wait.ask.includes(named), `"${named}" is not named in: ${wait.ask}`);
    }
  });
}

test("a unit pb held with no stop and no question asks the human to go on once its retries are spent", () => {
  const entry = { id: "002-x", unit: "X", kind: "decision", held: true, selfFault: true, autoRetries: 2, why: LOOP_WHY };

  const wait = parkedWait(entry, ledgerWith());

  assert.ok(wait !== null, "the human is never asked");
  assert.deepEqual(wait.options, ["Go on"]);
  assert.match(wait.ask, /did not move/);
});

test("go-on applies to pb's own failure whatever its run holds", () => {
  const entry = { id: "002-x", unit: "X", kind: "decision", held: true, selfFault: true, autoRetries: 0, green: true };

  assert.ok(parkedAnswers(entry, ledgerWith()).includes("go-on"));
  assert.ok(parkedAnswers(entry, null).includes("go-on"));
});

test("go-on does not stand in for an answer the unit waits on: its publish approval or a gate's question", () => {
  assert.ok(!parkedAnswers({ kind: "publish" }, CASES[0].ledger).includes("go-on"));
  assert.ok(!parkedAnswers({ kind: "decision" }, CASES[2].ledger).includes("go-on"));
});

// The parked entry from a live run, exactly as pb human parked list showed it, with its run moved where pb parks it.
function liveParkedUnit() {
  const repo = makeRepo();
  const id = "002-feat-worktrees-by-default";
  const parkedRoot = join(repo.dir, ".pairingbuddy", "parked", id);
  mkdirSync(join(parkedRoot, ".pairingbuddy"), { recursive: true });
  renameSync(join(repo.dir, ".pairingbuddy", "run"), join(parkedRoot, ".pairingbuddy", "run"));
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: repo.dir, encoding: "utf8" }).trim();
  writeFileSync(join(parkedRoot, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "feat-worktrees-by-default", branch, base: "main", tasks: [] }));
  const entry = { unit: "feat-worktrees-by-default", plan: null, branch, kind: "decision", why: `${LOOP_WHY}`, question: null, held: true, selfFault: true, autoRetries: 0, green: true, id, place: 2 };
  writeFileSync(join(parkedRoot, "parked.json"), JSON.stringify(entry));
  return { repo, id, entryPath: join(parkedRoot, "parked.json") };
}

test("pb human parked <id> go-on brings back a unit pb set aside for its own loop, with no stop and no question", () => {
  const { repo, id, entryPath } = liveParkedUnit();

  const said = pb(repo, "human", "parked", id, "go-on");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  assert.equal(JSON.parse(readFileSync(entryPath, "utf8")).goOn, true);
  const switched = pb(repo, "unit", "switch", id);
  assert.equal(switched.code, 0, `${switched.stderr}${switched.stdout}`);
});

test("pb human parked <id> go-on on a unit waiting at a gate question refuses and names the answers that apply", () => {
  const { repo, id } = liveParkedUnit();
  const ledgerPath = join(repo.dir, ".pairingbuddy", "parked", id, ".pairingbuddy", "run", "task", "ledger.json");
  updateLedger(ledgerPath, (ledger) => ({ ...ledger, needsHuman: GATE_QUESTION }));

  const said = pb(repo, "human", "parked", id, "go-on");

  assert.notEqual(said.code, 0);
  assert.match(`${said.stderr}${said.stdout}`, /approve/);
});
