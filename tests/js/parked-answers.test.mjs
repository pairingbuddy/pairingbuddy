// Every unit pb parks has an answer the human can give it, and what pb shows of the park names that answer. A unit pb set
// aside for its own failure (a loop, a crash, a refusal) has no stop and no question in its run, and still takes go-on:
// the human brings it back into the queue, and pb takes it up at the next task boundary.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { gateQuestion } from "../../shared-node/gates.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { CHOICE_WORDS, answerWord, parkedAnswers, parkedWait, replyWord } from "../../shared-node/parked-view.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

// How the ask names each answer: a choice's label, or the words the ask says it in.
const ANSWER_NAMES = { ...Object.fromEntries(Object.entries(CHOICE_WORDS).map(([label, word]) => [word, label])), rework: "type what should change" };

const GATE_QUESTION = { seq: 1, gate: "G:review", reason: "a finding needs a call", question: { question: "Go on?", options: [{ label: "approve" }, { label: "redo" }, { label: "stop" }] } };
const ledgerWith = (over = {}) => ({ stop: null, needsHuman: null, ...over });
const LOOP_WHY = "pb named the same step 3 times and the run did not move (run pb unit status)";

// Every parked kind pb writes (cli/pb.mjs parkOpenUnit, shared-node/parked.mjs queueHumanTask), in each state it can be in.
const CASES = [
  { name: "publish waiting for its approval", entry: { kind: "publish" }, ledger: ledgerWith({ needsHuman: { gate: "G:publish", question: { question: "Publish?" } } }) },
  { name: "publish already answered", entry: { kind: "publish" }, ledger: ledgerWith() },
  { name: "decision at a gate question", entry: { kind: "decision" }, ledger: ledgerWith({ needsHuman: GATE_QUESTION }) },
  { name: "decision at the go-on question after the human's stop", entry: { kind: "decision" }, ledger: ledgerWith({ needsHuman: { seq: 2, gate: "G:review", wait: "go-on", reason: "the human answered stop at G:review", question: { question: "Go on?", options: [{ label: "Go on" }, { label: "Stay stopped" }] } } }) },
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
      const shown = wait.options.some((option) => option === named || answerWord(option) === answer);
      assert.ok(shown || wait.ask.includes(named) || wait.typed?.word === answer, `"${named}" is not named in: ${wait.ask}`);
    }
  });
}

// The family: no dialog offers "Type something" where pb would refuse what is typed. Every parked unit the dialog asks
// about takes typed words as one of its own answers, and the help line says what they do there.
for (const { name, entry, ledger } of CASES) {
  test(`typed words for a parked unit (${name}) are an answer it takes`, () => {
    const full = { id: "001-export", unit: "Export", ...entry };

    const wait = parkedWait(full, ledger);

    // A wait with no typed answer (a human task: done once they did it) takes no words: the dialog skips them.
    if (wait === null || wait.typed === undefined) return;
    assert.ok(parkedAnswers(full, ledger).includes(wait.typed.word), `${wait.typed.word} is not an answer it takes`);
    assert.ok(wait.typed.does.length > 0, "the help line says what typed words do");
  });
}

// Go on would replay the loop pb already ran again on its own: the human is asked for guidance, with what pb tried.
test("a unit pb held with no stop and no question asks the human for guidance once it was taken up again for that failure, never Go on", () => {
  const entry = { id: "002-x", unit: "X", kind: "decision", held: true, selfFault: true, failureKey: "loop", offered: ["failure:loop"], why: LOOP_WHY };

  const wait = parkedWait(entry, ledgerWith());

  assert.ok(wait !== null, "the human is never asked");
  assert.deepEqual(wait.options, []);
  assert.equal(wait.typed.word, "go-on");
  assert.match(wait.ask, /did not move/);
  assert.match(wait.ask, /Tried: .*made no progress/);
});

test("a unit pb takes up again on its own, its retries left, asks nobody", () => {
  assert.equal(parkedWait({ id: "002-x", unit: "X", kind: "decision", held: true, selfFault: true, failureKey: "loop", why: LOOP_WHY }, ledgerWith()), null);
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

// The live G:type ask (2026-12-16): a parked unit's classifier was unsure, and the human typed the type with a reason.
const LIVE_TYPED = "new_feature: stopping with a clear message when the Workflow tool is missing is new behaviour and needs its own test";

test("pb human parked <id> redo <words> at G:type sends intake back with the words, bound to the type they name", () => {
  const { repo, id } = liveParkedUnit();
  const parkedRoot = join(repo.dir, ".pairingbuddy", "parked", id);
  const ledgerPath = join(parkedRoot, ".pairingbuddy", "run", "task", "ledger.json");
  updateLedger(ledgerPath, (ledger) => ({ ...ledger, taskType: "bug_fix", stage: { ...ledger.stage, name: "intake", status: "done" }, needsHuman: { seq: ledger.seq + 1, gate: "G:type", reason: "the classifier does not report certain", question: gateQuestion("G:type", { taskType: "bug_fix" }) } }));

  const said = pb(repo, "human", "parked", id, "redo", LIVE_TYPED);

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  const ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
  assert.equal(ledger.needsHuman, null, "the question is answered");
  assert.equal(ledger.stage.status, "redo", "intake runs again");
  assert.match(ledger.task, /Type: new_feature/, "the redone classification is bound to the human's type");
  const guidance = JSON.parse(readFileSync(join(parkedRoot, ".pairingbuddy", "human-guidance.json"), "utf8")).guidance;
  assert.equal(guidance.at(-1).feedback, LIVE_TYPED, "intake reads the words");
});

test("pb human parked <id> go-on <words> brings a held unit back with the words as guidance", () => {
  const { repo, id, entryPath } = liveParkedUnit();

  const said = pb(repo, "human", "parked", id, "go-on", "try", "the smaller fixture");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  assert.equal(JSON.parse(readFileSync(entryPath, "utf8")).goOn, true);
  const guidance = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "parked", id, ".pairingbuddy", "human-guidance.json"), "utf8")).guidance;
  assert.equal(guidance.at(-1).feedback, "try the smaller fixture");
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
  assert.match(`${said.stderr}${said.stdout}`, /approve/i);
});

// A parked unit's answers are the words pb human parked takes, typed as they stand: a wait's labels ("Go on", "Stay
// stopped") become one word each, so the line pb prints for them works when typed.
test("the answers to a parked unit stopped at a gate are words pb human parked takes", () => {
  const goOnWait = { seq: 2, gate: "G:review", wait: "go-on", reason: "the human answered stop at G:review", question: { question: "Go on?", options: [{ label: "Go on" }, { label: "Stay stopped" }] } };

  assert.deepEqual(parkedAnswers({ kind: "decision" }, ledgerWith({ needsHuman: goOnWait })), ["go-on", "stay-stopped", "redo"]);
});

test("the dialog's choice for a parked unit is the word pb human parked takes", () => {
  const wait = { kind: "decision", options: ["Go on", "Stay stopped"] };

  assert.equal(replyWord(wait, "Stay stopped"), "stay-stopped");
  assert.equal(replyWord(wait, "Go on"), "go-on");
  assert.equal(replyWord({ kind: "publish", options: ["Publish", "Keep it local"] }, "Keep it local"), "keep-local");
  assert.equal(replyWord({ kind: "decision", options: ["approve"] }, "something else"), null);
});

// The line a parked unit's question shows names the parked form: pb human approve works only on the open unit.
test("a parked unit's question that names pb human approve names pb human parked instead", () => {
  const needsHuman = { gate: "G:publish", question: { question: "The branch was only rebased. To push it, type: !.pairingbuddy/bin/pb human approve G:publish" } };

  const wait = parkedWait({ id: "003-fix", unit: "Fix", kind: "publish" }, ledgerWith({ needsHuman }));

  assert.doesNotMatch(wait.ask, /human approve/);
  assert.match(wait.ask, /!\.pairingbuddy\/bin\/pb human parked 003-fix publish/);
});
