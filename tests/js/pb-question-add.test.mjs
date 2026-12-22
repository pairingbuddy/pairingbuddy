// pb question add: under auto the session never asks the human on its own. A doubt it has goes to the unit's questions for
// the human (/pb-questions), and the run keeps going.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const unitOf = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const openUnit = (repo) => writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [] }));

test("adds the session's doubt to the open unit's questions, with the task it arose in", () => {
  const repo = makeRepo();
  openUnit(repo);

  const { code, stdout, stderr } = pb(repo, "question", "add", "--text", "Should", "the", "report", "count", "re-runs?");

  assert.equal(code, 0, stderr);
  assert.deepEqual(pbJson(stdout), { ok: true, added: true, n: 1, open: 1 });
  const [question] = unitOf(repo).questions;
  assert.equal(question.ambiguity, "Should the report count re-runs?");
  assert.equal(question.gate, "session");
  assert.equal(question.step, "the session");
  assert.equal(typeof question.task, "string");
});

// A likely repeat is pb's own guess, never a refusal: the doubt is added, marked with the open questions it may repeat.
test("a doubt that may repeat an open question is added, marked with the questions it may repeat", () => {
  const repo = makeRepo();
  openUnit(repo);
  pb(repo, "question", "add", "--text", "Should", "worktree_root", "move", "into", "DEFAULTS?");

  const { code, stdout, stderr } = pb(repo, "question", "add", "--text", "Does", "DEFAULTS", "need", "worktree_root", "for", "the", "bootstrap?");

  assert.equal(code, 0, stderr);
  assert.deepEqual(pbJson(stdout), { ok: true, added: true, n: 2, open: 2, mayRepeat: [1] });
  const [, added] = unitOf(repo).questions;
  assert.equal(added.ambiguity, "Does DEFAULTS need worktree_root for the bootstrap?");
  assert.deepEqual(added.mayRepeat, [1]);
});

test("--same-as n joins the doubt to open question n, which counts it and keeps its words as a note", () => {
  const repo = makeRepo();
  openUnit(repo);
  pb(repo, "question", "add", "--text", "Should", "worktree_root", "move", "into", "DEFAULTS?");

  const { code, stdout, stderr } = pb(repo, "question", "add", "--same-as", "1", "--text", "Does", "DEFAULTS", "need", "worktree_root?");

  assert.equal(code, 0, stderr);
  assert.deepEqual(pbJson(stdout), { ok: true, merged: true, n: 1, open: 1 });
  const [question] = unitOf(repo).questions;
  assert.equal(question.asked, 2);
  assert.deepEqual(question.notes, ["the session: Does DEFAULTS need worktree_root?"]);
});

test("--new adds the doubt as its own question even though it names the same code", () => {
  const repo = makeRepo();
  openUnit(repo);
  pb(repo, "question", "add", "--text", "Should", "worktree_root", "move", "into", "DEFAULTS?");

  const { code, stdout, stderr } = pb(repo, "question", "add", "--new", "--text", "Is", "DEFAULTS", "read", "before", "worktree_root", "is", "set?");

  assert.equal(code, 0, stderr);
  assert.deepEqual(pbJson(stdout), { ok: true, added: true, n: 2, open: 2 });
});

test("--same-as a number that is no open question refuses and adds nothing", () => {
  const repo = makeRepo();
  openUnit(repo);

  const { code, stderr } = pb(repo, "question", "add", "--same-as", "4", "--text", "Anything?");

  assert.equal(code, 1);
  assert.match(stderr, /no open question 4/);
  assert.equal(unitOf(repo).questions, undefined);
});

// Live case (2026-12-10, unit T11w): the unit held 20 questions, 15 of them answered and settled, so pb only counted the
// session's new question, lost its text, and still said added. Every question is kept in full, whatever the unit holds.
const many = (n, over = {}) => Array.from({ length: n }, (_, i) => ({ gate: "G:task-end", task: "Task 1: one", step: "a reviewer", ambiguity: `Old doubt number ${i}?`, ...over }));
const SETTLED = { answer: "yes", answeredAt: "2026-12-01T00:00:00.000Z", settled: "keep" };

test("a unit holding 20 settled questions takes the session's new question in full, under its number", () => {
  const repo = makeRepo();
  writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [], questions: many(20, SETTLED) }));

  const { code, stdout, stderr } = pb(repo, "question", "add", "--new", "--text", "Rework", "the", "three", "bugs?");

  assert.equal(code, 0, stderr);
  assert.deepEqual(pbJson(stdout), { ok: true, added: true, n: 21, open: 1 });
  const unit = unitOf(repo);
  assert.equal(unit.questions[20].ambiguity, "Rework the three bugs?");
  assert.equal(Object.hasOwn(unit, "questionsMore"), false);
});

test("a unit holding 20 open questions still takes the new one in full: added always means stored", () => {
  const repo = makeRepo();
  writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [], questions: many(20) }));

  const { code, stdout, stderr } = pb(repo, "question", "add", "--new", "--text", "Rework", "the", "three", "bugs?");

  assert.equal(code, 0, stderr);
  const answer = pbJson(stdout);
  assert.equal(answer.added, true);
  assert.equal(unitOf(repo).questions[answer.n - 1].ambiguity, "Rework the three bugs?");
  assert.equal(answer.open, 21);
});

test("a plan question with 20 already waiting is kept in full too", () => {
  const repo = makeRepo();
  const planFile = join(repo.dir, ".pairingbuddy", "run", "plan-questions.json");
  writeFileSync(planFile, JSON.stringify({ questions: many(20, { gate: "plan", task: "the plan" }) }));

  const { code, stdout, stderr } = pb(repo, "question", "add", "--new", "--text", "Split", "the", "tracer?");

  assert.equal(code, 0, stderr);
  assert.equal(pbJson(stdout).n, 21);
  const kept = JSON.parse(readFileSync(planFile, "utf8"));
  assert.equal(kept.questions[20].ambiguity, "Split the tracer?");
  assert.equal(Object.hasOwn(kept, "questionsMore"), false);
});
