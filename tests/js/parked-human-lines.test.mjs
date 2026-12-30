// A parked unit's waiting gate is the human's to answer while another unit builds: pb human parked <id> <answer> records the
// answer on the parked unit, never on the open one, and pb takes the unit up at the next boundary. Every choice /pb-questions
// offers for a parked unit runs that form, so none is refused (live, 2026-12-16: T8c waited at G:type while T11b built, and
// pb human approve G:type was refused).
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { entryFacts, unparkRun } from "../../shared-node/parked.mjs";
import { parkedRoute, parkedWait, replyWord } from "../../shared-node/parked-view.mjs";
import { GATE_OPTIONS, goOnQuestion } from "../../shared-node/gates.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { builtOnce, makeRepo, pb } from "./cli-repo-fixture.mjs";
import { recordedAnswer, runTap } from "./tap-fixture.mjs";

const gateQuestion = (gate) => ({ gate, reason: `the human decides at ${gate}`, seq: 1, askedAt: "2026-12-16T10:00:00.000Z", question: { question: "Is that right?", header: "Gate", options: GATE_OPTIONS, multiSelect: false } });

// One parked unit of each kind that waits on the human, as pb unit park leaves it.
const PARKED = [
  { id: "001-t8a", unit: "T8a", kind: "publish", why: "its pull request waits for the human's approval", ledger: { kind: "publish", taskType: "publish", needsHuman: { gate: "G:publish", reason: "the pull request waits for the human", seq: 1, question: { question: "Publish it?", header: "Publish", options: [{ label: "publish" }, { label: "keep local" }, { label: "redo" }], multiSelect: false } } } },
  { id: "002-t8c", unit: "T8c", kind: "decision", why: "it waits for the human at G:type", ledger: { needsHuman: gateQuestion("G:type") } },
  { id: "003-t9a", unit: "T9a", kind: "decision", why: "it waits for the human at G:type", ledger: { stage: { name: "intake", status: "done", runId: "r1", attempt: 1 }, gates: { "G:type": { source: "human", answer: "stop" } }, stop: { code: "human-stopped", reason: "the human answered stop at G:type", seq: 1 }, needsHuman: { ...gateQuestion("G:type"), wait: "go-on", question: goOnQuestion("G:type") } } },
  { id: "004-t9b", unit: "T9b", kind: "decision", why: "its run stopped: step-failed", ledger: { stop: { code: "step-failed", reason: "step-failed: the runner broke", seq: 1 } } },
  { id: "005-t10", unit: "T10", kind: "decision", held: true, why: "pb named the same step 3 times", ledger: {} },
];

// The units whose ask offers a choice to type as a line; the rest are answered in the human's own words.
const WITH_LINES = ["001-t8a", "002-t8c", "003-t9a"];

const parkedRun = (dir, id) => join(dir, ".pairingbuddy", "parked", id, ".pairingbuddy", "run");

// The open unit T11b, building, and the parked units beside it.
const fixture = builtOnce(({ openUnit = true } = {}) => {
  const repo = makeRepo();
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: repo.dir, encoding: "utf8" }).trim();
  for (const { id, unit, kind, held, why, ledger } of PARKED) {
    mkdirSync(join(parkedRun(repo.dir, id), "task"), { recursive: true });
    writeLedger(join(parkedRun(repo.dir, id), "task", "ledger.json"), { ...baseLedger({ task: unit }), stage: { name: "intake", status: "done", runId: "r1", attempt: 1 }, ...ledger });
    writeFileSync(join(parkedRun(repo.dir, id), "unit.json"), JSON.stringify({ unit, branch, base: "main", tasks: [] }));
    writeFileSync(join(repo.dir, ".pairingbuddy", "parked", id, "parked.json"), JSON.stringify({ unit, plan: null, branch, kind, why: why ?? null, ...(held ? { held } : {}), id, place: Number.parseInt(id, 10) }));
  }
  if (openUnit) writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T11b", branch, base: "main", tasks: [] }));
  else rmSync(join(repo.dir, ".pairingbuddy", "run", "task"), { recursive: true, force: true });
  return { repo };
});

const openRunFiles = (dir) => ["task/ledger.json", "unit.json"].map((name) => readFileSync(join(dir, ".pairingbuddy", "run", name), "utf8"));
const parkedLedger = (dir, id) => readLedger(join(parkedRun(dir, id), "task", "ledger.json"));
const entryOf = (dir, id) => ({ ...JSON.parse(readFileSync(join(dir, ".pairingbuddy", "parked", id, "parked.json"), "utf8")), id });

test("pb human parked <id> approve answers a parked unit's G:type while another unit builds, and the parked unit is ready", () => {
  const { repo } = fixture();
  const before = openRunFiles(repo.dir);

  const said = pb(repo, "human", "parked", "002-t8c", "approve");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  assert.equal(parkedLedger(repo.dir, "002-t8c").gates["G:type"].answer, "approve");
  assert.deepEqual(openRunFiles(repo.dir), before, "the open unit was touched");
  assert.equal(entryFacts(repo.dir, entryOf(repo.dir, "002-t8c"), null).waiting, false);
});

test("pb human parked <id> go-on answers the go-on question a parked unit's stop left, and lifts the stop", () => {
  const { repo } = fixture();

  const said = pb(repo, "human", "parked", "003-t9a", "go-on");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  const ledger = parkedLedger(repo.dir, "003-t9a");
  assert.equal(ledger.needsHuman, null);
  assert.equal(ledger.stop, null);
  assert.equal(entryFacts(repo.dir, entryOf(repo.dir, "003-t9a"), null).waiting, false);
});

// The human stopped a parked unit at G:type, and later picked Go on for it from /pb-questions, which pb kept on its entry
// only: the go-on is their answer at that gate. pb takes the unit up on its own, and the switch approves the gate as theirs.
test("a parked unit the human said go on to after their own stop at a gate is taken up, and the switch approves that gate", () => {
  const { repo } = fixture({ openUnit: false });
  const ledgerPath = join(parkedRun(repo.dir, "003-t9a"), "task", "ledger.json");
  writeLedger(ledgerPath, { ...readLedger(ledgerPath), needsHuman: null });
  const entryPath = join(repo.dir, ".pairingbuddy", "parked", "003-t9a", "parked.json");
  writeFileSync(entryPath, JSON.stringify({ ...JSON.parse(readFileSync(entryPath, "utf8")), goOn: true }));

  assert.equal(entryFacts(repo.dir, entryOf(repo.dir, "003-t9a"), null).route, "go-on");
  const said = pb(repo, "unit", "switch", "003-t9a");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  const ledger = readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"));
  assert.equal(ledger.stop, null);
  assert.deepEqual([ledger.gates["G:type"].source, ledger.gates["G:type"].answer], ["human", "approve"]);
});

// A unit parked at a decision reads the answers already given, as a parked publish does: an answer to act on is work pb
// takes up, and the switch releases the stop it was parked on, so the unit named "can go on" goes on.
test("a unit parked on a stop whose unit holds an answer to act on is work pb takes up, and the switch releases its stop", () => {
  const { repo } = fixture({ openUnit: false });
  const unitPath = join(parkedRun(repo.dir, "004-t9b"), "unit.json");
  const unit = { ...JSON.parse(readFileSync(unitPath, "utf8")), questions: [{ gate: "session", task: "T9b", ambiguity: "Should the orders export skip void rows?", answer: "Yes: skip them" }] };
  writeFileSync(unitPath, JSON.stringify(unit));
  const entry = entryOf(repo.dir, "004-t9b");

  assert.equal(entryFacts(repo.dir, entry, null).route, "work");
  assert.equal(parkedRoute(entry, parkedLedger(repo.dir, "004-t9b"), { unit })?.route, "work");
  const said = pb(repo, "unit", "switch", "004-t9b");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  assert.equal(readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json")).stop, null);
});

test("pb human approve <gate> for a gate a parked unit holds is refused with the line that answers it", () => {
  const { repo } = fixture();

  const said = pb(repo, "human", "approve", "G:type");

  assert.notEqual(said.code, 0);
  assert.match(said.stderr, /"T8c"/);
  assert.match(said.stderr, /"T8c" waits at G:type: Answer it by picking "Approve" in \/pb-questions/);
});

// Every choice /pb-questions offers for a parked unit, as the word pb human parked takes for it.
function everyChoice() {
  const { repo } = fixture();
  return PARKED.flatMap(({ id }) => {
    const wait = parkedWait(entryOf(repo.dir, id), parkedLedger(repo.dir, id));
    return (wait?.options ?? []).map((option) => [id, replyWord(wait, option)]);
  });
}

test("every choice /pb-questions offers for a parked unit works when picked, and leaves the open unit alone", () => {
  const choices = everyChoice();
  assert.deepEqual([...new Set(choices.map(([id]) => id))].sort(), WITH_LINES, "every parked unit with a choice is offered");

  for (const [id, word] of choices) {
    const { repo } = fixture();
    const before = openRunFiles(repo.dir);

    const said = pb(repo, "human", "parked", id, word);

    assert.equal(said.code, 0, `refused: ${id} ${word}\n${said.stderr}${said.stdout}`);
    assert.deepEqual(openRunFiles(repo.dir), before, `the open unit was touched by: ${id} ${word}`);
  }
});

test("pb status --action, with every parked unit waiting on the human, sends the human to /pb-questions", () => {
  const { repo } = fixture({ openUnit: false });

  const { action } = JSON.parse(pb(repo, "status", "--action", "--json").stdout);

  assert.doesNotMatch(action, /human parked/, action);
  assert.match(action, /\/pb-questions/);
  assert.doesNotMatch(action, /human approve/);
});

// ---------- a redo, by any path, leaves the same note for the unit it sends back ----------

const guidanceAt = (root) => {
  const path = join(root, ".pairingbuddy", "human-guidance.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).guidance : [];
};
const parkedRoot = (dir, id) => join(dir, ".pairingbuddy", "parked", id);
const withoutTime = ({ timestamp: _t, ...rest }) => rest;
const NO_NOTE = { agent: "intake", context: "redo at G:type of attempt 1", feedback: "The human sent intake back at G:type with no note, after attempt 1. Do not repeat that result." };

// The redo paths that take no words from the human, each leaving the unit it sent back open, in repo.dir.
const REDO_PATHS = {
  "the in-session answer, through the tap": () => {
    const { repo } = fixture();
    const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
    writeLedger(ledgerPath, { ...readLedger(ledgerPath), stage: { name: "intake", status: "done", runId: "r1", attempt: 1 }, needsHuman: gateQuestion("G:type") });
    runTap(repo, recordedAnswer(repo, gateQuestion("G:type").question, "redo"));
    assert.equal(readLedger(ledgerPath).stage.status, "redo");
    return repo;
  },
  "pb human parked <id> redo, once the unit is taken up": () => {
    const { repo } = fixture();
    const said = pb(repo, "human", "parked", "002-t8c", "redo");
    assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
    assert.equal(parkedLedger(repo.dir, "002-t8c").stage.status, "redo");
    unparkRun(repo.dir, "002-t8c");
    return repo;
  },
};

for (const [path, sendBack] of Object.entries(REDO_PATHS)) {
  test(`a redo by ${path} leaves the note the next attempt reads`, () => {
    assert.deepEqual(guidanceAt(sendBack().dir).map(withoutTime), [NO_NOTE]);
  });

  test(`pb human approve, undoing a redo by ${path} before it restarts, takes its note back and keeps every other`, () => {
    const repo = sendBack();
    const path = join(repo.dir, ".pairingbuddy", "human-guidance.json");
    const kept = { agent: "intake", timestamp: "2026-12-16T09:00:00.000Z", context: "kept", feedback: "keep me", persistent: true };
    writeFileSync(path, JSON.stringify({ guidance: [kept, ...guidanceAt(repo.dir)] }));

    const said = pb(repo, "human", "approve", "G:type");

    assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
    assert.deepEqual(guidanceAt(repo.dir), [kept]);
  });
}

test("pb human parked <id> redo leaves its note on the parked unit, never in the guidance the building unit reads", () => {
  const { repo } = fixture();

  pb(repo, "human", "parked", "002-t8c", "redo");

  assert.deepEqual(guidanceAt(repo.dir), [], "the open unit's steps would read it");
  assert.deepEqual(guidanceAt(parkedRoot(repo.dir, "002-t8c")).map(withoutTime), [NO_NOTE]);
});

// A parked redo is undone only once its unit is open again (pb human approve above): until then the parked unit takes
// no approve, so its note waits with it.
test("pb human parked <id> approve after its redo is refused and leaves the parked unit's note as it is", () => {
  const { repo } = fixture();
  pb(repo, "human", "parked", "002-t8c", "redo");

  const said = pb(repo, "human", "parked", "002-t8c", "approve");

  assert.notEqual(said.code, 0, said.stdout);
  assert.equal(parkedLedger(repo.dir, "002-t8c").stage.status, "redo");
  assert.deepEqual(guidanceAt(parkedRoot(repo.dir, "002-t8c")).map(withoutTime), [NO_NOTE]);
});

test("taking a parked unit up adds its notes after the guidance already there", () => {
  const { repo } = fixture();
  const kept = { agent: "all", timestamp: "2026-12-16T09:00:00.000Z", context: "kept", feedback: "keep me", persistent: true };
  writeFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), JSON.stringify({ guidance: [kept] }));
  pb(repo, "human", "parked", "002-t8c", "redo");

  unparkRun(repo.dir, "002-t8c");

  assert.deepEqual(guidanceAt(repo.dir).map(withoutTime), [withoutTime(kept), NO_NOTE]);
});
