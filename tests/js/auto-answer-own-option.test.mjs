// pb's own answer to a question is one of that question's own offered options. Live: pb answered doubts with a reply
// about something else (the human's words about splitting work into a later task, answering a doubt about restoring a
// helper), because it matched the human's earlier answers to a new doubt by shared words; and the session's own note,
// filed in the guidance, came back as "the human's earlier decision". Meaning is declared, never guessed from wording:
// what the human decided earlier reaches every step in the task, the plan and the guidance, and the doubt is answered by
// what it offers (the session's recommendation, else its first option, else to go on as the task says).
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { GO_ON_ANSWER, addQuestions, pbDecisions, reworkTask } from "../../shared-node/questions.mjs";
import { existingTaskFor } from "../../shared-node/task-once.mjs";
import { proofDoubtText } from "../../shared-node/mutation-proof.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const AT = { at: "2026-12-01T00:00:00.000Z" };
const DOUBT = { step: "the session", ambiguity: "The task needs a new field in the generated widget client file. Edit the file in place?", options: ["Edit it in place", "Regenerate it"] };
const decided = (doubt, unit = { questions: [] }) => addQuestions(unit, { gate: "session", task: "Task 3", doubts: [doubt] }, AT).questions.at(-1);

test("a doubt pb decides is answered by its first offered option", () => {
  const question = decided(DOUBT);

  assert.equal(question.answer, "Edit it in place");
  assert.equal(question.answeredBy, "pb");
  assert.equal(question.followed, undefined);
});

test("the human's earlier answer to another question of the unit never answers a new doubt, whatever words they share", () => {
  const earlier = { gate: "session", task: "Task 1", step: "the session", ambiguity: "May pb edit the generated widget client file in place?", answer: "No: regenerate it from the schema, never edit it in place", answeredAt: AT.at, settled: "keep" };

  const question = decided(DOUBT, { questions: [earlier] });

  assert.ok(DOUBT.options.includes(question.answer), `one of the doubt's own options: ${question.answer}`);
});

test("the session's recommendation is the option it offers, with its words", () => {
  const recommended = { ...DOUBT, options: ["Do as recommended", "Leave it as it is"], autoAnswer: "Do as recommended: regenerate it", act: { answer: "Do as recommended", does: "rework" } };

  assert.equal(decided(recommended).answer, "Do as recommended: regenerate it");
});

test("a doubt that offers options is answered by them, never by the plan's graph", () => {
  const unit = { questions: [], otherUnits: [{ unit: "Widget store", built: true }] };
  const doubt = { step: "the session", ambiguity: "Does the Widget store unit's schema need a version field here?", options: ["Add the field", "Leave it out"] };

  const question = decided(doubt, unit);

  assert.equal(question.answer, "Add the field");
  assert.equal(question.act, undefined, "no restack the doubt did not offer");
});

// Live: a product question with no recommendation ("does this change need a new decision record?") named a word that was
// also the name of the unit under this one, and pb answered it with a note about that unit's stacking. A question pb
// decides with no option of its own is answered for itself, as the task says, never with another unit's or question's text.
test("a question with no option of its own is answered as the task says, with no other unit's or decision's text", () => {
  const widgetDecision = { gate: "session", task: "Task 1", step: "the session", ambiguity: "Is the widget unit's work on this branch?", answer: "Go on: widget's work is under this unit (it is stacked on its branch)", answeredBy: "pb", answeredAt: AT.at, settled: "keep" };
  const orders = { unit: "orders", stackedOn: { unit: "widget", branch: "pb/widget", local: true }, under: [{ unit: "widget", files: ["src/widget.js"] }], otherUnits: [{ unit: "pricing", built: true, files: ["src/pricing.js"] }], questions: [widgetDecision] };
  const doubt = { step: "the session", ambiguity: "Does the orders change to widget totals and pricing need a new decision record? Options: a new record, change the code, or judge it out of scope." };

  const decidedUnit = addQuestions(orders, { gate: "session", task: "Task 2", doubts: [doubt] }, AT);
  const question = decidedUnit.questions.at(-1);

  assert.equal(question.answer, GO_ON_ANSWER);
  assert.equal(question.act, undefined, "no restack the question did not offer");
  assert.ok(pbDecisions(decidedUnit).some(({ ambiguity, answer }) => ambiguity === doubt.ambiguity && answer === GO_ON_ANSWER), "listed for the human at the end");
});

// Live: two doubts of pb's proof (a test passed at once, and the file its mutation changed was not counted as production
// code) named a file only another unit's branch had, and pb answered them "Restack on <that unit>", which merged that
// unit's branch in. An option that carries an act belongs to the question it was made for: a proof doubt offers none.
test("a doubt of pb's proof about a test is answered as the task says, never with a restack onto the unit its file names", () => {
  const orders = { unit: "orders", stackedOn: { unit: "widget", branch: "pb/widget", local: true }, otherUnits: [{ unit: "orders follow-up", built: true, files: ["src/orders-total.js"] }], questions: [] };
  const doubts = [{ survived: true, file: "src/orders-total.js" }, { survived: false, missing: "src/orders-total.js is not counted as production code" }].map((proof) => ({ step: "pb's proof", ambiguity: proofDoubtText("orders total sums the lines", proof) }));

  const questions = addQuestions(orders, { gate: "G:publish", task: "Task 2", doubts }, AT).questions;

  assert.deepEqual(questions.map(({ answer, act, options }) => ({ answer, act, options })), doubts.map(() => ({ answer: GO_ON_ANSWER, act: undefined, options: undefined })));
});

// Who answered is declared on the answer when pb records it (answeredBy), and every label reads it: a rework pb settled
// from its own answer never names the human.
test("a rework task names who answered: pb under auto, or the human", () => {
  const asked = { task: "Task 4", ambiguity: "The drafter found 2 likely defects. Should they be reworked?", answer: "Rework: fix both, each with a test" };

  assert.match(reworkTask("TB7", 2, { ...asked, answeredBy: "pb" }).context, /\*\*pb's answer under auto:\*\* Rework: fix both/);
  assert.doesNotMatch(reworkTask("TB7", 2, { ...asked, answeredBy: "pb" }).context, /human/);
  assert.match(reworkTask("TB7", 2, asked).context, /\*\*The human's answer:\*\* Rework: fix both/);
});

test("one answer makes one rework task, whoever answered it", () => {
  const question = { task: "Task 4", ambiguity: "Should they be reworked?", answer: "Rework: fix both", answeredBy: "pb" };
  const { title, text } = reworkTask("TB7", 2, question);
  const body = text.split("\n").slice(2).join("\n");

  assert.equal(existingTaskFor({ tasks: [{ title, body }] }, { question }), title);
});

const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const unitOf = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));

test("pb question add takes the session's recommendation over a note in the guidance and a decision in the plan", () => {
  const repo = makeRepo();
  writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB7", plan: "docs/plan.md", tasks: [], commits: [], questions: [] }));
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  writeFileSync(join(repo.dir, "docs", "plan.md"), "# Plan\n\n## TB1\n\n- [x] **Task 1: widget list**\n\n  The human decided: Should the widget client file be edited in place? → No, regenerate it\n\n## TB7\n\n- [ ] **Task 2: widget detail**\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), JSON.stringify({ guidance: [{ agent: "coding-session", timestamp: AT.at, context: "a note", feedback: "The widget client file needs a new field: edit the generated file in place." }] }));

  const said = pbJson(pb(repo, "question", "add", "--recommend", "regenerate the widget client file", "--text", ...DOUBT.ambiguity.split(" ")).stdout);

  assert.equal(said.answer, "Do as recommended: regenerate the widget client file");
  assert.doesNotMatch(JSON.stringify(unitOf(repo)), /earlier decision/);
});
