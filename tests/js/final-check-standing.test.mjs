// A final check's result is a fact of what it ran on (Progress rule 3, one fingerprint): a pass or a failure recorded on the
// tree and the inputs of now (parkInputs) stands, so a new publish run of the same unit keeps it, never runs it again and
// files no second doubt for a standing failure. The draft's list of kept doubts is bounded like every list pb writes. A failed
// one is routed by what it changes (rule 5): no code change is declared to fix it, so it is a doubt pb keeps for the end
// review and the draft lists, and the publish goes on. Live: every new publish run reran each check, a failure of the
// machine (a missing registry login, a held port) was answered "Rework it in this unit", and each publish stopped on it.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { failedCheckDoubts, standingFinalCheck, withUnitFinalChecks } from "../../shared-node/final-check-results.mjs";
import { KEPT_DOUBTS_SHOWN, addQuestions, answerAct, keptDoubts } from "../../shared-node/questions.mjs";
import { withDefectsForReview } from "../../shared-node/draft-defects.mjs";

const ON = { tree: "tree-widget-1", inputs: "inputs-1" };
const CHECK = { id: "1.orders-smoke", task: "Task A", description: "The orders stack starts", command: "./scripts/orders-smoke.sh" };
const ran = (result, on = ON) => withUnitFinalChecks({ unit: "Widget" }, [{ ...CHECK, result, note: `orders smoke (exit ${result === "pass" ? 0 : 1})`, at: "2027-01-01T10:00:00.000Z" }], on);

describe("a final check's pass stands while what it ran on is unchanged", () => {
  test("a pass on this tree under these inputs is kept for the next publish run", () => {
    assert.equal(standingFinalCheck(ran("pass"), CHECK, ON)?.result, "pass");
  });

  test("a moved tree, moved inputs or another command runs it again", () => {
    assert.equal(standingFinalCheck(ran("pass"), CHECK, { ...ON, tree: "tree-widget-2" }), null);
    assert.equal(standingFinalCheck(ran("pass"), CHECK, { ...ON, inputs: "inputs-2" }), null);
    assert.equal(standingFinalCheck(ran("pass"), { ...CHECK, command: "./scripts/orders-smoke.sh --fresh" }, ON), null);
  });

  test("a failure on this tree under these inputs is kept too, and runs again once either moves", () => {
    assert.equal(standingFinalCheck(ran("fail"), CHECK, ON)?.result, "fail");
    assert.equal(standingFinalCheck(ran("fail"), CHECK, { ...ON, tree: "tree-widget-2" }), null);
    assert.equal(standingFinalCheck(ran("fail"), CHECK, { ...ON, inputs: "inputs-2" }), null);
  });

  test("a check not run and a result an older pb kept with no fingerprint are never kept", () => {
    assert.equal(standingFinalCheck({ finalChecks: [{ ...CHECK, result: "pass", note: "ok", at: "2026-12-01T00:00:00.000Z" }] }, CHECK, ON), null);
  });

  test("a new result of a check takes the place of its earlier one", () => {
    const again = withUnitFinalChecks(ran("fail"), [{ ...CHECK, result: "pass", note: "ok", at: "2027-01-01T11:00:00.000Z" }], ON);
    assert.deepEqual(again.finalChecks.map(({ id, result }) => [id, result]), [["1.orders-smoke", "pass"]]);
  });
});

describe("a failed final check is a doubt pb keeps, never a rework by default", () => {
  const failed = [{ ...CHECK, result: "fail", note: "no registry login (exit 1)" }];
  const unit = addQuestions({ unit: "Widget" }, { gate: "G:publish", task: "Task A", doubts: failedCheckDoubts(failed) }, { at: "2027-01-01T10:00:00.000Z" });

  test("pb's answer keeps the work as it is, settled at once, so the publish goes on", () => {
    const [question] = unit.questions;
    assert.equal(question.answeredBy, "pb");
    assert.equal(question.settled, "keep");
    assert.equal(answerAct(question), null);
    assert.match(question.ambiguity, /The orders stack starts: no registry login \(exit 1\)/);
  });

  test("the human can still ask for the rework from the same question", () => {
    assert.deepEqual(answerAct({ ...unit.questions[0], answer: "Rework it in this unit" }), { does: "rework" });
  });

  test("a standing failure kept by a later publish run files no second doubt", () => {
    const kept = withUnitFinalChecks(unit, failed, ON);
    const again = [standingFinalCheck(kept, CHECK, ON)];
    assert.deepEqual(failedCheckDoubts(again, kept, ON), []);
    assert.equal(failedCheckDoubts(failed, kept, { ...ON, tree: "tree-widget-2" }).length, 1);
  });

  test("a passing or not-run check raises no doubt", () => {
    assert.deepEqual(failedCheckDoubts([{ ...CHECK, result: "pass", note: "ok" }, { ...CHECK, result: "not run", note: "needs a person" }]), []);
  });
});

describe("every doubt pb kept for the end review is listed in the draft's body", () => {
  const CUT = "pb cut t-orders-3 from the task: needs the live payment sandbox. Keep them cut, or ask for them in a new task";
  const GAP = "g-widget-2: an empty widget name is refused (review). pb did not have it built: it was cut from the task: no fixture. Keep the work as it is, or ask for this in a new task";
  const unit = addQuestions({ unit: "Widget" }, { gate: "G:publish", task: "Task A", doubts: [{ step: "the session", ambiguity: CUT }, { step: "a review finding pb did not have built", ambiguity: GAP }, { step: "a reviewer", ambiguity: "Rework the widget cache?", options: ["Rework them in this unit", "Leave them as they are"], act: { answer: "Rework them in this unit", does: "rework" } }] });
  const others = [{ gate: "G:task-end", step: "a reviewer", ambiguity: "An orders doubt at task end", answer: "Go on", answeredBy: "pb", settled: "keep" }, { gate: "G:publish", step: "the human", ambiguity: "The human's own widget answer", answer: "Keep it", settled: "keep" }, { ...unit.questions[0], ambiguity: "A kept doubt pb reopened as rework", settled: "rework" }];

  test("a cut case and a gap left as a doubt are listed with their reasons; a rework, the human's and another gate's are not", () => {
    assert.deepEqual(keptDoubts({ questions: [...unit.questions, ...others] }), [{ gist: CUT }, { gist: GAP }]);
  });

  test("past its bound the list ends on how many more there are and where they all are", () => {
    const many = addQuestions({ unit: "Widget" }, { gate: "G:publish", task: "Task A", doubts: Array.from({ length: KEPT_DOUBTS_SHOWN + 3 }, (_, n) => ({ step: "the session", ambiguity: `pb cut t-orders-${n}` })) });
    const doubts = keptDoubts(many);
    assert.equal(doubts.length, KEPT_DOUBTS_SHOWN + 1);
    assert.equal(doubts.at(-2).gist, `pb cut t-orders-${KEPT_DOUBTS_SHOWN - 1}`);
    assert.equal(doubts.at(-1).gist, "+ 3 more doubts pb kept: the end review and the report list every one");
    assert.equal(keptDoubts({ questions: many.questions.slice(0, KEPT_DOUBTS_SHOWN) }).length, KEPT_DOUBTS_SHOWN);
  });

  test("the draft's section for review names each", () => {
    const body = withDefectsForReview("## Summary\n\nAdds widget orders.\n", keptDoubts(unit));
    assert.match(body, /## Likely defects left for review\n\n- pb cut t-orders-3 from the task: needs the live payment sandbox/);
    assert.match(body, /- g-widget-2: an empty widget name is refused/);
  });
});
