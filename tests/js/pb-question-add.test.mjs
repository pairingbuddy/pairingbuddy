// pb question add: the session never asks the human. pb decides the doubt at once, with the session's recommendation when it
// gives one, writes the decision into the task, and the run keeps going; the end review lists it.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { GO_ON_ANSWER, settleVerb } from "../../shared-node/questions.mjs";
import { endReviewFacts, gateQuestion, PUBLISH_GATE } from "../../shared-node/gates.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const unitOf = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const openUnit = (repo) => writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [] }));

test("pb decides the session's doubt at once on the open unit's questions, with the task it arose in", () => {
  const repo = makeRepo();
  openUnit(repo);

  const { code, stdout, stderr } = pb(repo, "question", "add", "--text", "Should", "the", "report", "count", "re-runs?");

  assert.equal(code, 0, stderr);
  const said = pbJson(stdout);
  assert.deepEqual({ ...said, action: undefined }, { ok: true, added: true, n: 1, answer: GO_ON_ANSWER, action: undefined });
  assert.match(said.action, /pb decided it.*go on/i);
  assert.doesNotMatch(said.action, /\/pb-questions|waits for the human/);
  const [question] = unitOf(repo).questions;
  assert.equal(question.ambiguity, "Should the report count re-runs?");
  assert.equal(question.gate, "session");
  assert.equal(question.step, "the session");
  assert.equal(question.answeredBy, "pb");
  assert.equal(question.settled, "keep", "an answer that asks for no work only guides, so it is settled at once");
  assert.equal(typeof question.task, "string");
});

test("pb takes the session's recommendation as its answer, to be settled as a rework at the next boundary", () => {
  const repo = makeRepo();
  openUnit(repo);

  const { code, stdout, stderr } = pb(repo, "question", "add", "--recommend", "Keep the old name as an alias", "--text", "Rename", "the", "flag?");

  assert.equal(code, 0, stderr);
  assert.equal(pbJson(stdout).answer, "Do as recommended: Keep the old name as an alias");
  const [question] = unitOf(repo).questions;
  assert.equal(question.answeredBy, "pb");
  assert.equal(question.settled, undefined, "a rework is settled by the session at the next task boundary");
  assert.equal(question.recommended, "Keep the old name as an alias");
});

// Live case: the task's review found a defect in the code it built (a two-step write whose retry skips the second step),
// and the session set it aside with no recommendation, so pb went on as the task says and the defect was kept. A defect
// the review declares is a behaviour change, work and not a doubt (ARCHITECTURE.md, Progress rules 1 and 5): the session
// declares it with the one declaration, --new-behaviour, never by its words, and pb's own answer is the work, settled as a
// rework at the next boundary.
test("a defect the session declares behaviour is answered by pb with the work, settled as a rework, and listed in the end review", () => {
  const repo = makeRepo();
  openUnit(repo);

  const { code, stdout, stderr } = pb(repo, "question", "add", "--new-behaviour", "--text", "The", "widget", "retry", "skips", "step", "two");

  assert.equal(code, 0, stderr);
  const [question] = unitOf(repo).questions;
  assert.equal(pbJson(stdout).answer, question.answer);
  assert.notEqual(question.answer, GO_ON_ANSWER);
  assert.equal(question.changes, "behaviour");
  assert.equal(question.answeredBy, "pb");
  assert.equal(question.settled, undefined, "never kept: a rework is settled by the session at the next task boundary");
  assert.equal(settleVerb(question), "rework");
  const facts = endReviewFacts(repo.dir);
  assert.match(gateQuestion(PUBLISH_GATE, { reason: "pb decided 1 thing", facts }).question, /Answered by pb[^\n]*widget retry skips step two/);
});

test("the same words with no declaration stay a doubt pb keeps: pb reads no meaning from wording", () => {
  const repo = makeRepo();
  openUnit(repo);

  assert.equal(pb(repo, "question", "add", "--text", "The", "widget", "retry", "has", "a", "bug").code, 0);

  const [question] = unitOf(repo).questions;
  assert.equal(question.answer, GO_ON_ANSWER);
  assert.equal(question.settled, "keep");
  assert.equal(question.changes, undefined);
});

test("a gap in pb is never a behaviour change in the project, and --defect is no declaration of its own", () => {
  const repo = makeRepo();
  openUnit(repo);

  assert.notEqual(pb(repo, "question", "add", "--pb-gap", "--new-behaviour", "--text", "A gap").code, 0);
  assert.notEqual(pb(repo, "question", "add", "--defect", "--text", "The", "widget", "retry", "skips", "step", "two").code, 0);
  assert.equal(unitOf(repo).questions, undefined);
});

test("the old flags that joined a doubt to an open question are gone", () => {
  const repo = makeRepo();
  openUnit(repo);

  assert.notEqual(pb(repo, "question", "add", "--same-as", "1", "--text", "Anything?").code, 0);
  assert.notEqual(pb(repo, "question", "add", "--new", "--text", "Anything?").code, 0);
  assert.equal(unitOf(repo).questions, undefined);
});

// Live case (2026-12-10): the unit held 20 questions, 15 of them answered and settled, so pb only counted the session's new
// question, lost its text, and still said added. Every question is kept in full, whatever the unit holds.
const many = (n, over = {}) => Array.from({ length: n }, (_, i) => ({ gate: "G:task-end", task: "Task 1: one", step: "a reviewer", ambiguity: `Old doubt number ${i}?`, ...over }));
const SETTLED = { answer: "yes", answeredAt: "2026-12-01T00:00:00.000Z", settled: "keep" };

test("a unit holding 20 settled questions takes the session's new question in full, under its number", () => {
  const repo = makeRepo();
  writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [], questions: many(20, SETTLED) }));

  const { code, stdout, stderr } = pb(repo, "question", "add", "--text", "Rework", "the", "three", "bugs?");

  assert.equal(code, 0, stderr);
  assert.equal(pbJson(stdout).n, 21);
  const unit = unitOf(repo);
  assert.equal(unit.questions[20].ambiguity, "Rework the three bugs?");
  assert.equal(Object.hasOwn(unit, "questionsMore"), false);
});

test("a plan question with 20 already kept is kept in full too, decided by pb", () => {
  const repo = makeRepo();
  const planFile = join(repo.dir, ".pairingbuddy", "run", "plan-questions.json");
  writeFileSync(planFile, JSON.stringify({ questions: many(20, { gate: "plan", task: "the plan", ...SETTLED }) }));

  const { code, stdout, stderr } = pb(repo, "question", "add", "--text", "Split", "the", "tracer?");

  assert.equal(code, 0, stderr);
  assert.equal(pbJson(stdout).n, 21);
  const kept = JSON.parse(readFileSync(planFile, "utf8"));
  assert.equal(kept.questions[20].ambiguity, "Split the tracer?");
  assert.equal(kept.questions[20].answeredBy, "pb");
  assert.equal(Object.hasOwn(kept, "questionsMore"), false);
});

// Live: a session filed a gap in pb itself with pb question add, and it landed in the unit's task as a decision for the
// human. A gap in pb is no decision about the project: --pb-gap records it in pb's own gaps record, kept with the reports,
// and the unit's questions and task stay as they were.
const gapsPath = (repo) => join(repo.dir, ".pairingbuddy", "reports", "pb-gaps.json");

test("a gap in pb goes to pb's gaps record, never into the unit's questions or task", () => {
  const repo = makeRepo();
  openUnit(repo);

  const { code, stdout, stderr } = pb(repo, "question", "add", "--pb-gap", "--text", "The", "merge", "review", "lenses", "cannot", "run", "git");

  assert.equal(code, 0, stderr);
  const said = pbJson(stdout);
  assert.equal(said.pbGap, true);
  assert.equal(said.added, undefined, "no question was added");
  assert.match(said.action, /gap in pb/i);
  assert.doesNotMatch(said.action, /written into the task|pb decided/);
  assert.equal(unitOf(repo).questions, undefined, "the unit holds no question for it");
  const { gaps } = JSON.parse(readFileSync(gapsPath(repo), "utf8"));
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].text, "The merge review lenses cannot run git");
  assert.equal(gaps[0].unit, "TB1");
  assert.equal(typeof gaps[0].at, "string");
});

test("gaps in pb add up in the record, between units too", () => {
  const repo = makeRepo();

  assert.equal(pb(repo, "question", "add", "--pb-gap", "--text", "First", "gap").code, 0);
  openUnit(repo);
  assert.equal(pb(repo, "question", "add", "--pb-gap", "--text", "Second", "gap").code, 0);

  const { gaps } = JSON.parse(readFileSync(gapsPath(repo), "utf8"));
  assert.deepEqual(gaps.map(({ text, unit }) => [text, unit ?? null]), [["First gap", null], ["Second gap", "TB1"]]);
  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "plan-questions.json")), false, "no plan question either");
});

// The unit's end review lists the gaps its sessions found in pb, so the human can pass them on: a line apart, never a
// question, and nothing that holds the publish.
test("the unit's end review lists its gaps in pb, apart from its questions", () => {
  const repo = makeRepo();
  openUnit(repo);
  assert.equal(pb(repo, "question", "add", "--pb-gap", "--text", "The", "lenses", "cannot", "run", "git").code, 0);

  const facts = endReviewFacts(repo.dir);
  const review = gateQuestion(PUBLISH_GATE, { reason: "pb decided 1 thing for you while the run went on", facts }).question;

  assert.deepEqual(facts.pbGaps.map(({ text }) => text), ["The lenses cannot run git"]);
  assert.equal(facts.doubts, undefined, "it is no question");
  assert.match(review, /Gap in pb[^\n]*: The lenses cannot run git/, review);
});

test("a gap in pb takes no recommendation: there is nothing in the project to rework", () => {
  const repo = makeRepo();
  openUnit(repo);

  assert.notEqual(pb(repo, "question", "add", "--pb-gap", "--recommend", "Fix pb", "--text", "A gap").code, 0);
  assert.equal(unitOf(repo).questions, undefined);
});
