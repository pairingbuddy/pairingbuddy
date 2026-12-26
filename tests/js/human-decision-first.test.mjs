// pb's own answer follows the human's earlier decision. Live (an older pb): in auto mode pb answered a doubt itself against
// what the human had decided earlier in the same plan (whether a kind of file may be edited in place). Before pb decides a
// doubt freshly (its first option, the session's recommendation, the plan's graph), it looks for a decision of the human's
// on record that covers it: an answered question of this unit, a "The human decided" line in the plan, persistent guidance.
// It follows the one it finds and records which. Pure rules over shared-node/questions.mjs, and the real CLI.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { addQuestions, humanDecisionFor } from "../../shared-node/questions.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const AT = { at: "2026-12-01T00:00:00.000Z" };
const EARLIER = { source: "question", said: "May pb edit the generated widget client file in place?", answer: "No: regenerate it from the schema, never edit it in place" };
const DOUBT = { step: "the session", ambiguity: "The task needs a new field in the generated widget client file. Edit the file in place?", options: ["Edit it in place", "Regenerate it"] };

test("a doubt the human's earlier decision covers is answered by that decision, and the question names which it followed", () => {
  const unit = addQuestions({ questions: [] }, { gate: "session", task: "Task 3", doubts: [DOUBT] }, { ...AT, human: [EARLIER] });

  const [question] = unit.questions;
  assert.match(question.answer, /^Follow the human's earlier decision: No: regenerate it from the schema/);
  assert.deepEqual(question.followed, EARLIER);
  assert.equal(question.answeredBy, "pb");
});

test("the human's decision wins over the session's recommendation and the first option", () => {
  const recommended = { ...DOUBT, autoAnswer: "Do as recommended: edit it in place" };
  const [question] = addQuestions({ questions: [] }, { gate: "session", task: "Task 3", doubts: [recommended] }, { ...AT, human: [EARLIER] }).questions;
  assert.match(question.answer, /^Follow the human's earlier decision/);
});

test("with nothing on record that covers the doubt, pb decides freshly as before", () => {
  const other = { source: "question", said: "Should the todo list sort by due date?", answer: "Yes, by due date" };
  const [question] = addQuestions({ questions: [] }, { gate: "session", task: "Task 3", doubts: [DOUBT] }, { ...AT, human: [other] }).questions;
  assert.equal(question.answer, "Edit it in place");
  assert.equal(question.followed, undefined);
});

test("the closest decision on record is the one followed", () => {
  const near = { source: "guidance", said: "Never edit generated files in place; regenerate them", answer: "Never edit generated files in place; regenerate them" };
  const far = { source: "plan", said: "Should the widget list page show archived widgets?", answer: "No" };
  assert.deepEqual(humanDecisionFor(DOUBT.ambiguity, [far, near]), near);
  assert.equal(humanDecisionFor("Should the footer show the build number?", [far, near]), null);
});

const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const unitOf = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const add = (repo, text) => pbJson(pb(repo, "question", "add", "--text", ...text.split(" ")).stdout);

test("pb question add follows an answer the human gave to an earlier question of this unit", () => {
  const repo = makeRepo();
  const earlier = { gate: "session", task: "Task 1", step: "the session", ambiguity: EARLIER.said, answer: EARLIER.answer, answeredBy: "human", answeredAt: AT.at, settled: "keep" };
  writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [], questions: [earlier] }));

  const said = add(repo, DOUBT.ambiguity);

  assert.match(said.answer, /^Follow the human's earlier decision: No: regenerate it/);
  assert.equal(unitOf(repo).questions.at(-1).followed.source, "question");
});

test("pb question add follows the human's persistent guidance and a decision written into the plan", () => {
  const repo = makeRepo();
  writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB2", plan: "docs/plan.md", tasks: [], commits: [], questions: [] }));
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  writeFileSync(join(repo.dir, "docs", "plan.md"), "# Plan\n\n## TB1\n\n- [x] **Task 1: widget list**\n\n  The human decided: Should the widget list page show archived widgets? → No, only active ones\n\n## TB2\n\n- [ ] **Task 2: widget detail**\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), JSON.stringify({ guidance: [{ agent: "all", timestamp: AT.at, context: "persistent", feedback: "Never edit generated files in place; regenerate them from the schema." }] }));

  const fromGuidance = add(repo, DOUBT.ambiguity);
  const fromPlan = add(repo, "The widget detail page could link archived widgets from the widget list page. Show archived widgets there?");

  assert.match(fromGuidance.answer, /^Follow the human's earlier decision: Never edit generated files in place/);
  assert.match(fromPlan.answer, /^Follow the human's earlier decision: No, only active ones/);
  const [first, second] = unitOf(repo).questions;
  assert.equal(first.followed.source, "guidance");
  assert.equal(second.followed.source, "plan");
});
