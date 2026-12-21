// The CLI side of an answered stop (shared-node/needs-you.mjs stopStanding): a question the session asks while a stop that
// asks the human stands is linked to it, and once every one of them is answered, the next pb status --action takes the
// next step itself: it passes the answers on as guidance and clears the stop as pb stage fail would, so the session does
// not have to work out what to do with them.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { makeRepo, pb, pbWithEnv } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";
import { answerAct } from "../../shared-node/questions.mjs";

const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const unitOf = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const openUnit = (repo, questions = []) => writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [], questions }));
const STOP = { code: "tests-not-built", reason: "tests-not-built: the task needs behaviour no test was written for: the reader skips a blank line", seq: 4, why: "the task needs behaviour no test was written for: the reader skips a blank line" };
const atTaskEnd = { stage: { name: "code-config", status: "done", runId: "wf_1", attempt: 2, startedAt: null }, stages: [{ name: "code-config", status: "done" }], stop: STOP };

test("a question the session asks while a stop that asks the human stands is linked to that stop", () => {
  const repo = makeRepo({ ledger: atTaskEnd });
  openUnit(repo);

  const { code, stderr } = pb(repo, "question", "add", "--text", "Which", "test", "shows", "the", "reader", "skipping", "a", "blank", "line?");

  assert.equal(code, 0, stderr);
  assert.deepEqual(unitOf(repo).questions[0].forStop, { code: STOP.code, seq: STOP.seq });
});

test("once every question the stop raised is answered, pb status --action passes the answers on and clears the stop", () => {
  const repo = makeRepo({ ledger: atTaskEnd });
  const asked = { gate: "session", task: "Task 20", step: "the session", ambiguity: "Does the reader already have a test for it?", forStop: { code: STOP.code, seq: STOP.seq } };
  openUnit(repo, [{ ...asked, answer: "yes, in the reader tests", answeredAt: "2026-12-18T10:00:00.000Z" }]);

  const { code, stdout, stderr } = pb(repo, "status", "--action", "--json");

  assert.equal(code, 0, stderr);
  const result = pbJson(stdout);
  assert.equal(repo.ledger().stop, null, "the stop is cleared");
  assert.match(result.action, /answered every question the stop .* raised/);
  const guidance = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), "utf8")).guidance;
  assert.ok(guidance.some(({ feedback }) => /already have a test for it\? Answer: yes, in the reader tests/.test(feedback)), JSON.stringify(guidance));

  const waiting = makeRepo({ ledger: atTaskEnd });
  openUnit(waiting, [asked]);
  pb(waiting, "status", "--action", "--json");
  assert.deepEqual(waiting.ledger().stop, STOP, "a stop with an open question still waits on the human");
  assert.equal(existsSync(join(waiting.dir, ".pairingbuddy", "human-guidance.json")), false);
});

// Under auto, a stop whose question names a rework inside the unit as recommended (--recommend) is taken once, not
// parked: pb answers the question with it, the stop clears with the answer as guidance, the stage gets its tries again,
// and G:publish asks the human whether to keep it. A second stop of the same stage in the same task waits as before.
const AUTO = { PAIRINGBUDDY_GATE_POLICY: "auto" };
const REWORK = "Keep widgets and add orders_v2 beside it; a later task drops widgets";
const WHY = "The migration drops widgets, which the reports still read.";
const RED = { code: "tests-red", reason: "tests-red: 12 tests outside the task fail", seq: 7, why: "build test by test: the same tests still fail" };
const redAtBuild = { stage: { name: "code-tdd", status: "active", runId: "wf_1", attempt: 3, startedAt: null }, stages: [], stop: RED, stopsCleared: { "code-tdd": 2 } };
const ledgerFile = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");

test("under auto, a stop question with a recommended rework is taken once: answered by pb, cleared, and asked at G:publish", () => {
  const repo = makeRepo({ ledger: redAtBuild });
  openUnit(repo);

  const { code, stdout, stderr } = pbWithEnv(repo, AUTO, "question", "add", "--recommend", REWORK, "--text", WHY);

  assert.equal(code, 0, stderr);
  assert.equal(pbJson(stdout).took, REWORK);
  const [asked, publish] = unitOf(repo).questions;
  assert.equal(asked.recommended, REWORK, "the recommendation is data on the stop's question");
  assert.equal(asked.answeredBy, "pb");
  assert.equal(answerAct(asked)?.does, "rework", "pb's answer is the rework the question offers");
  assert.equal(asked.settled, "rework", "settled once, as the rework this task runs now");
  assert.equal(publish.gate, "G:publish");
  assert.match(publish.ambiguity, /Keep widgets and add orders_v2/);
  assert.equal(publish.answer, undefined, "the human decides whether to keep it");
  const ledger = repo.ledger();
  assert.equal(ledger.stop, null, "the stop is cleared, not parked");
  assert.equal(ledger.stopsCleared["code-tdd"], 0, "the stage gets its tries again");
  const guidance = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), "utf8")).guidance;
  assert.ok(guidance.some(({ feedback }) => feedback.includes(REWORK)), JSON.stringify(guidance));
});

test("a second stop of the same stage in the same task is not taken again: its question waits, and the stop stands", () => {
  const repo = makeRepo({ ledger: redAtBuild });
  openUnit(repo);
  pbWithEnv(repo, AUTO, "question", "add", "--recommend", REWORK, "--text", WHY);
  const again = { ...RED, seq: 9 };
  writeLedger(ledgerFile(repo), { ...repo.ledger(), stage: { ...redAtBuild.stage, attempt: 4 }, stop: again });

  const { code, stdout, stderr } = pbWithEnv(repo, AUTO, "question", "add", "--new", "--recommend", "Restore orders_v2 from widgets", "--text", "The suite still fails on the orders_v2 reports.");

  assert.equal(code, 0, stderr);
  assert.equal(pbJson(stdout).took, undefined);
  const second = unitOf(repo).questions.at(-1);
  assert.equal(second.recommended, "Restore orders_v2 from widgets", "the recommendation is kept as data for the human");
  assert.equal(second.answer, undefined);
  assert.deepEqual(repo.ledger().stop, again, "the stop waits, and auto parks it as before");
});

test("outside auto, a recommended rework is data on the stop's question, and the human's pick of it asks for the rework", () => {
  const repo = makeRepo({ ledger: redAtBuild });
  openUnit(repo);

  const { code, stderr } = pb(repo, "question", "add", "--recommend", REWORK, "--text", WHY);

  assert.equal(code, 0, stderr);
  const [asked] = unitOf(repo).questions;
  assert.equal(asked.recommended, REWORK);
  assert.equal(asked.answer, undefined);
  assert.equal(answerAct({ ...asked, answer: asked.options[0] })?.does, "rework");
  assert.deepEqual(repo.ledger().stop, RED);
});
