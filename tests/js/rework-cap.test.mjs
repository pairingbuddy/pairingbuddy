// Scenario: rework-cap. A rework opened from a review of a rework is a follow-up, and a unit has at most FOLLOW_UPS of
// them in a row: the follow-up's review leaves open notes, never another rework, and the unit goes to the human at
// G:publish with the notes listed. Live case: one unit went Rework 3e to 3j over a day, each opened from the last one's
// review, until the human capped it by hand. Pure tests of the rule in shared-node/rework-cap.mjs and its caps in
// shared-node/auto-route.mjs.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { FOLLOW_UPS, REWORKS_IN_ROW, autoDecide, holdFrom, reworkIsLast, reworkMayOpen } from "../../shared-node/auto-route.mjs";
import { NOTE_MAX, followUpAtCap, openNotes, openedFromReview, reviewReworksInRow, reworkRefused, settlesAsNote } from "../../shared-node/rework-cap.mjs";

const ENDED = "2026-12-14T10:00:00.000Z";
const BEFORE = "2026-12-14T09:00:00.000Z";
const AFTER = "2026-12-14T11:00:00.000Z";

const task = (title, over = {}) => ({ title, endedAt: ENDED, ...over });
const reviewQuestion = (title, over = {}) => ({ gate: "G:task-end", task: title, step: "the final review", ambiguity: `${title} was ticked done while its review had found a real problem. Should they be reworked?`, ...over });

describe("the cap is the one failure pattern's", () => {
  test("a unit has one follow-up in a row: a rework, then its follow-up", () => {
    assert.equal(FOLLOW_UPS, 1);
    assert.equal(REWORKS_IN_ROW, 2);
  });

  test("the first and second review-born task may open, the third may not; the second is the last", () => {
    assert.deepEqual([1, 2, 3].map(reworkMayOpen), [true, true, false]);
    assert.deepEqual([1, 2, 3].map(reworkIsLast), [false, true, true]);
  });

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
    const unit = { tasks: [task("Rework 2")], openNotes: [{ task: "Rework 2", note: "a stale comment (a.mjs:3)" }] };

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
  const unit = (...reworks) => ({ tasks: [task("T0"), ...reworks.map((title) => task(title, { fromReview: true }))] });

  test("a rework and its follow-up open", () => {
    assert.equal(reworkRefused(unit(), true), false);
    assert.equal(reworkRefused(unit("R1"), true), false);
  });

  test("a rework of the follow-up does not", () => {
    assert.equal(reworkRefused(unit("R1", "R2"), true), true);
  });

  test("a task not born of a review always opens", () => {
    assert.equal(reworkRefused(unit("R1", "R2", "R3"), false), false);
  });
});

describe("G:task-end of the follow-up turns its review's findings into open notes", () => {
  test("the follow-up is at the cap", () => {
    assert.equal(followUpAtCap({ tasks: [task("T0"), task("R1", { fromReview: true })], openedFromReview: true }), true);
  });

  test("the first rework is not", () => {
    assert.equal(followUpAtCap({ tasks: [task("T0")], openedFromReview: true }), false);
  });

  test("a task not born of a review is not, whatever ran before it", () => {
    assert.equal(followUpAtCap({ tasks: [task("T0"), task("R1", { fromReview: true }), task("R2", { fromReview: true })], openedFromReview: false }), false);
    assert.equal(followUpAtCap({ tasks: [task("T0"), task("R1", { fromReview: true })] }), false);
  });
});

describe("settling pb's own rework answer past the cap leaves a note instead of a task", () => {
  const pbAnswer = { ...reviewQuestion("R1"), answer: "Rework them in this unit", answeredBy: "pb" };

  test("pb's answer after a plain task settles as a rework", () => {
    assert.equal(settlesAsNote({ tasks: [task("T0")], questions: [pbAnswer] }, pbAnswer), false);
  });

  test("pb's answer after the follow-up settles as a note", () => {
    assert.equal(settlesAsNote({ tasks: [task("T0"), task("R1", { fromReview: true }), task("R2", { fromReview: true })], questions: [pbAnswer] }, pbAnswer), true);
  });

  test("a rework already settled and not run yet counts toward the row", () => {
    const pending = { ...pbAnswer, settled: "rework", rework: "Rework 1 in T1a: x" };

    assert.equal(settlesAsNote({ tasks: [task("T0"), task("R0", { fromReview: true })], questions: [pending, pbAnswer] }, pbAnswer), true);
    assert.equal(settlesAsNote({ tasks: [task("T0"), task("Rework 1 in T1a: x", { fromReview: true })], questions: [pending, pbAnswer] }, pbAnswer), false);
  });

  test("the human's answer always settles as they asked", () => {
    const human = { ...pbAnswer, answeredBy: undefined };

    assert.equal(settlesAsNote({ tasks: [task("T0"), task("R1", { fromReview: true }), task("R2", { fromReview: true })] }, human), false);
  });
});

describe("an open note is one line: what it is and where", () => {
  test("each finding an item names is a note of its own", () => {
    const items = [{ step: "the final review", ambiguity: "R2 was ticked done while its review had found 2 real problems. Should they be reworked?", findings: ["order_total ignores quantity (cart.py:3)", "a stale comment (a.mjs:9)"] }];

    assert.deepEqual(openNotes(items, "R2\n\nbody"), [{ task: "R2", note: "order_total ignores quantity (cart.py:3)" }, { task: "R2", note: "a stale comment (a.mjs:9)" }]);
  });

  test("an item with no finding is its words, without the question it asks", () => {
    const items = [{ step: "final checks", ambiguity: "R2: a final check failed: live-smoke (timed out). Should the task be reworked so they pass?" }];

    assert.deepEqual(openNotes(items, "R2"), [{ task: "R2", note: "R2: a final check failed: live-smoke (timed out)." }]);
  });

  test("a note is one line, cut with an ellipsis past its limit", () => {
    const [{ note }] = openNotes([{ findings: [`a ${"very ".repeat(80)}long\nfinding (x.mjs:1)`] }], "R2");

    assert.equal(note.length, NOTE_MAX);
    assert.ok(note.endsWith("…"));
    assert.doesNotMatch(note, /\n/);
  });
});
