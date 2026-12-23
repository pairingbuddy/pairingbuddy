// Scenario: rework-cap. Reworks born of a review are a row of tries under the stall rule's test: a retry must bring
// something new. The row goes on while each review leaves a finding no review before it left, or fewer findings, and once
// a review leaves only what an earlier one left, that review leaves open notes, never another rework, and the unit goes to the human at G:publish with the notes listed. Live case: one unit went Rework 3e
// to 3j over a day, each opened from the last one's review, until the human capped it by hand. Pure tests of the rule in
// shared-node/rework-cap.mjs.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { autoDecide, holdFrom } from "../../shared-node/auto-route.mjs";
import { findingNotes, followUpAtCap, openedFromReview, reviewReworksInRow, reworkRefused } from "../../shared-node/rework-cap.mjs";

const ENDED = "2026-12-14T10:00:00.000Z";
const BEFORE = "2026-12-14T09:00:00.000Z";
const AFTER = "2026-12-14T11:00:00.000Z";

const task = (title, over = {}) => ({ title, endedAt: ENDED, ...over });
const reviewQuestion = (title, over = {}) => ({ gate: "G:task-end", task: title, step: "the final review", ambiguity: `${title} was ticked done while its review had found a real problem. Should they be reworked?`, ...over });

describe("the row's end is the one failure pattern's", () => {
  test("the hold the cap leaves is G:publish waiting on the human, which sets the unit aside", () => {
    const hold = holdFrom({ needsHuman: { gate: "G:publish", reason: "the unit's follow-up rework left open notes: 2" } });

    assert.equal(hold.kind, "gate");
    assert.deepEqual(autoDecide({ hold, park: "park" }), { do: "park" });
  });
});

describe("a task opened with no plan is born of a review when the task before it left findings and the human said nothing since", () => {
  test("a unit with no task yet opens no rework", () => {
    assert.equal(openedFromReview({ tasks: [] }), false);
  });

  test("the last task left a question at G:task-end", () => {
    const unit = { tasks: [task("Task 1")], questions: [reviewQuestion("Task 1")] };

    assert.equal(openedFromReview(unit), true);
  });

  test("the last task left an open note", () => {
    const unit = { tasks: [task("Rework 2")], questions: [{ kind: "note", gate: "G:publish", task: "Rework 2", note: "a stale comment (a.mjs:3)" }] };

    assert.equal(openedFromReview(unit), true);
  });

  test("a task recorded with its whole text is matched by its title line", () => {
    const unit = { tasks: [task("Task 1\n\n**Goal:** more")], questions: [reviewQuestion("Task 1")] };

    assert.equal(openedFromReview(unit), true);
  });

  test("the last task left nothing for review", () => {
    const unit = { tasks: [task("Task 1")], questions: [reviewQuestion("Task 0")] };

    assert.equal(openedFromReview(unit), false);
  });

  test("a question from another gate is no review finding", () => {
    const unit = { tasks: [task("Task 1")], questions: [reviewQuestion("Task 1", { gate: "G:scenarios" })] };

    assert.equal(openedFromReview(unit), false);
  });

  test("the human answered a question since the last task ended: the next task is theirs", () => {
    const unit = { tasks: [task("Task 1")], questions: [reviewQuestion("Task 1", { answer: "Rework: also cover the empty cart", answeredAt: AFTER })] };

    assert.equal(openedFromReview(unit), false);
  });

  test("an answer from before the last task ended, pb's own answer, or the settled close is not the human asking", () => {
    for (const answered of [{ answer: "Yes", answeredAt: BEFORE }, { answer: "Rework them in this unit", answeredBy: "pb", answeredAt: AFTER }, { answer: "Settled: the task that raised it ended with its full suite passing.", answeredAt: AFTER }]) {
      const unit = { tasks: [task("Task 1")], questions: [reviewQuestion("Task 1", answered)] };
      assert.equal(openedFromReview(unit), true, JSON.stringify(answered));
    }
  });

  test("a task recorded before pb kept its end time is never taken for the human's", () => {
    const unit = { tasks: [{ title: "Task 1" }], questions: [reviewQuestion("Task 1", { answer: "Rework: x", answeredAt: AFTER })] };

    assert.equal(openedFromReview(unit), true);
  });
});

describe("a plan's task is born of a review only when pb itself answered rework for it", () => {
  const settled = (over) => ({ ...reviewQuestion("Task 1"), answer: "Rework them in this unit", settled: "rework", rework: "Rework 1 in T1a: a problem", ...over });

  test("a rework pb answered", () => {
    assert.equal(openedFromReview({ tasks: [], questions: [settled({ answeredBy: "pb" })] }, { planTitle: "Rework 1 in T1a: a problem" }), true);
  });

  test("a rework the human answered", () => {
    assert.equal(openedFromReview({ tasks: [], questions: [settled({})] }, { planTitle: "Rework 1 in T1a: a problem" }), false);
  });

  test("a planned task, though the last task left findings", () => {
    const unit = { tasks: [task("Task 1")], questions: [settled({ answeredBy: "pb" })] };

    assert.equal(openedFromReview(unit, { planTitle: "Task 2: totals" }), false);
  });
});

describe("how many review-born tasks the unit ran in a row", () => {
  test("counts back from the last task to the first that was not born of a review", () => {
    const tasks = [task("T0"), task("R1", { fromReview: true }), task("T2"), task("R3", { fromReview: true }), task("R4", { fromReview: true })];

    assert.equal(reviewReworksInRow(tasks), 2);
    assert.equal(reviewReworksInRow([]), 0);
    assert.equal(reviewReworksInRow([task("T0")]), 0);
  });
});

describe("opening a review-born task past the cap is refused", () => {
  const left = (title) => reviewQuestion(title, { findings: ["x drops y (a.mjs:3)"] });
  const unit = (...reworks) => ({ tasks: [task("T0"), ...reworks.map((title) => task(title, { fromReview: true }))], questions: ["T0", ...reworks].map(left) });

  test("a rework opens after the task its row started from", () => {
    assert.equal(reworkRefused(unit(), true), false);
  });

  test("a rework after a review that left only what the one before it left does not", () => {
    assert.equal(reworkRefused(unit("R1"), true), true);
  });

  test("a task not born of a review always opens", () => {
    assert.equal(reworkRefused(unit("R1", "R2", "R3"), false), false);
  });
});

describe("G:task-end of a review-born task turns its review's findings into open notes once they bring nothing new", () => {
  const items = [{ step: "the final review", ambiguity: "R1 left x. Should it be reworked?", findings: ["x drops y (a.mjs:3)"] }];

  test("the review left only what the review before it left", () => {
    assert.equal(followUpAtCap({ tasks: [task("T0")], questions: [reviewQuestion("T0", { findings: ["x drops y (a.mjs:3)"] })], openedFromReview: true }, items, "R1"), true);
  });

  test("the first rework of a task whose review left something else is not", () => {
    assert.equal(followUpAtCap({ tasks: [task("T0")], questions: [reviewQuestion("T0", { findings: ["another (b.mjs:1)"] })], openedFromReview: true }, items, "R1"), false);
  });

  test("a task not born of a review is not, whatever ran before it", () => {
    const unit = { tasks: [task("T0"), task("R1", { fromReview: true })], questions: [reviewQuestion("T0", { findings: ["x drops y (a.mjs:3)"] })] };
    assert.equal(followUpAtCap({ ...unit, openedFromReview: false }, items, "R2"), false);
    assert.equal(followUpAtCap(unit, items, "R2"), false);
  });
});

describe("an open note is one line: what it is and where", () => {
  test("each finding an item names is a note of its own", () => {
    const items = [{ step: "the final review", ambiguity: "R2 was ticked done while its review had found 2 real problems. Should they be reworked?", findings: ["order_total ignores quantity (cart.py:3)", "a stale comment (a.mjs:9)"] }];

    assert.deepEqual(findingNotes(items, "R2\n\nbody"), [{ task: "R2", note: "order_total ignores quantity (cart.py:3)" }, { task: "R2", note: "a stale comment (a.mjs:9)" }]);
  });

  test("an item with no finding is its words, without the question it asks", () => {
    const items = [{ step: "final checks", ambiguity: "R2: a final check failed: live-smoke (timed out). Should the task be reworked so they pass?" }];

    assert.deepEqual(findingNotes(items, "R2"), [{ task: "R2", note: "R2: a final check failed: live-smoke (timed out)." }]);
  });

  test("a note is one line, kept whole: the ask that shows it is bounded, the page holds it all", () => {
    const [{ note }] = findingNotes([{ findings: [`a ${"very ".repeat(80)}long\nfinding (x.mjs:1)`] }], "R2");

    assert.equal(note, `a ${"very ".repeat(80)}long finding (x.mjs:1)`);
  });
});
