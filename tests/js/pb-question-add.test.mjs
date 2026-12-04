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
  assert.deepEqual(pbJson(stdout), { ok: true, added: true, open: 1 });
  const [question] = unitOf(repo).questions;
  assert.equal(question.ambiguity, "Should the report count re-runs?");
  assert.equal(question.gate, "session");
  assert.equal(question.step, "the session");
  assert.equal(typeof question.task, "string");
});

test("a doubt that may repeat an open question is refused until the session says which it is, with the candidates named", () => {
  const repo = makeRepo();
  openUnit(repo);
  pb(repo, "question", "add", "--text", "Should", "worktree_root", "move", "into", "DEFAULTS?");

  const { code, stdout, stderr } = pb(repo, "question", "add", "--text", "Does", "DEFAULTS", "need", "worktree_root", "for", "the", "bootstrap?");

  assert.equal(code, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /may repeat an open question, so nothing was added/);
  assert.match(stderr, /1: "Should worktree_root move into DEFAULTS\?"/);
  assert.match(stderr, /--same-as <n>/);
  assert.match(stderr, /--new/);
  assert.equal(unitOf(repo).questions.length, 1);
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
  assert.deepEqual(pbJson(stdout), { ok: true, added: true, open: 2 });
});

test("--same-as a number that is no open question refuses and adds nothing", () => {
  const repo = makeRepo();
  openUnit(repo);

  const { code, stderr } = pb(repo, "question", "add", "--same-as", "4", "--text", "Anything?");

  assert.equal(code, 1);
  assert.match(stderr, /no open question 4/);
  assert.equal(unitOf(repo).questions, undefined);
});
