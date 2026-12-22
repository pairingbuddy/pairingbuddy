// pb question add: the session never asks the human. pb decides the doubt at once, with the session's recommendation when it
// gives one, writes the decision into the task, and the run keeps going; the end review lists it.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { GO_ON_ANSWER } from "../../shared-node/questions.mjs";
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
