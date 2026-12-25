// The review of the files resolved by hand in a merge of the unit's base: a Mend task that reviews only those files with
// the code mend lenses, recorded as reviewed at its head once it ends, so G:publish under auto passes and drafts. Under
// auto, and when the human picks it at G:publish, the route names that review in place of a wait on the human.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { handResolved } from "../../shared-node/publish.mjs";
import { isMergeReviewTitle, mergeNeedingReview, mergeReviewTask, withMergeReviewed } from "../../shared-node/unit-end.mjs";
import { REVIEW_CHOICE, parkedAnswers, parkedRoute, parkedWait } from "../../shared-node/parked-view.mjs";
import { PUBLISH_GATE, REVIEW_FIRST_LABEL, gateQuestion, recordAnswer } from "../../shared-node/gates.mjs";

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
const merged = (over = {}) => ({ sha: SHA, resolved: ["src/a.mjs", "src/b.mjs"], ...over });

describe("the review task", () => {
  test("names the merge, its files resolved by hand, and how to judge them: both sides kept, no marker, the suite green", () => {
    const { title, text } = mergeReviewTask("Export", 2, merged());

    assert.equal(title, `Mend 2 in Export: review the files resolved by hand in the merge at ${SHA.slice(0, 7)}`);
    assert.ok(isMergeReviewTitle(title));
    assert.match(text, /^- \[ \] \*\*Mend 2 in Export: review the files resolved by hand/);
    assert.match(text, /src\/a\.mjs, src\/b\.mjs/);
    assert.match(text, /both sides/i);
    assert.match(text, /conflict marker/);
    assert.match(text, /full suite/);
  });

  test("is told apart from every other task title", () => {
    assert.equal(isMergeReviewTitle("Mend 1 in Export: the full suite fails at HEAD abcdef1"), false);
    assert.equal(isMergeReviewTitle("Task A"), false);
  });
});

describe("which merge needs its review", () => {
  test("the first merge with files resolved by hand and no review", () => {
    const unit = { baseMerges: [{ sha: OTHER, resolved: [] }, merged()] };

    assert.equal(mergeNeedingReview(unit, ["Task A"])?.sha, SHA);
  });

  test("none once a task for that merge is in the plan, done or not: one review per merge", () => {
    const unit = { baseMerges: [merged()] };
    const { title } = mergeReviewTask("Export", 1, merged());

    assert.equal(mergeNeedingReview(unit, [title]), null);
  });

  test("none once the merge is recorded as reviewed", () => {
    assert.equal(mergeNeedingReview({ baseMerges: [merged({ reviewed: { head: OTHER } })] }, []), null);
  });
});

describe("recorded as reviewed", () => {
  test("the review task's end records its merge reviewed at the task's head, and G:publish no longer asks about it", () => {
    const unit = { baseMerges: [merged(), { sha: OTHER, resolved: ["c.mjs"] }] };
    const { title } = mergeReviewTask("Export", 1, merged());

    const after = withMergeReviewed(unit, title, OTHER);

    assert.deepEqual(after.baseMerges[0].reviewed, { head: OTHER });
    assert.equal(after.baseMerges[1].reviewed, undefined, "only the merge the task names");
    assert.match(handResolved(after), /c\.mjs/);
    assert.doesNotMatch(handResolved(after), /a\.mjs/);
  });

  test("any other task leaves the unit as it was", () => {
    const unit = { baseMerges: [merged()] };

    assert.equal(withMergeReviewed(unit, "Task A", OTHER), unit);
  });

  // Live: every lens said it could not run git, none compared the files with the merge's parents, and the merge was
  // recorded as reviewed. A review that could not see its subject reviewed nothing.
  test("a review whose lenses could not see the files leaves the merge unreviewed, so G:publish still holds it", () => {
    const unit = { baseMerges: [merged()] };
    const { title } = mergeReviewTask("Export", 1, merged());

    const after = withMergeReviewed(unit, title, OTHER, ["code", "existing-behaviour"]);

    assert.equal(after, unit);
    assert.match(handResolved(after), /a\.mjs/);
  });

  test("a merge reviewed holds G:publish no more", () => {
    assert.equal(handResolved({ baseMerges: [merged({ reviewed: { head: OTHER } })] }), null);
  });
});

describe("a parked publish blocked only by files resolved by hand", () => {
  const entry = { id: "001-export", unit: "Export", kind: "publish", head: OTHER };
  const ledger = { kind: "publish", gates: {}, needsHuman: { gate: "G:publish", reason: "files resolved by hand" }, stop: null };
  const unit = { unit: "Export", plan: ".pairingbuddy/plan.md", baseMerges: [merged()], tasks: [] };

  test("under auto is taken up to review them, never left waiting on the human", () => {
    const routed = parkedRoute(entry, ledger, { auto: true, unit });

    assert.equal(routed?.route, "merge-review");
    assert.match(routed.why, /review/);
  });

  test("once per head: taken up for it at this head already, it waits on the human", () => {
    const offered = { ...entry, offered: [`merge-review:${OTHER}`] };

    assert.equal(parkedRoute(offered, ledger, { auto: true, unit }), null);
  });

  test("with no plan to hold the review task, it waits on the human as before", () => {
    assert.equal(parkedRoute(entry, ledger, { auto: true, unit: { ...unit, plan: null } }), null);
  });

  test("a fix branch publishing would force-push stays the human's", () => {
    const rebased = { ...unit, fixOf: "https://example.invalid/pr/1", branch: "fix", rebased: { onto: "main", parentFrom: SHA, parentTo: OTHER, headBefore: SHA } };

    assert.equal(parkedRoute(entry, ledger, { auto: true, unit: rebased }), null);
  });

  test("with a human, the publish question offers the review beside publish and keep local", () => {
    const wait = parkedWait(entry, ledger, { auto: false, unit });

    assert.ok(wait.options.includes(REVIEW_CHOICE), JSON.stringify(wait.options));
    assert.ok(parkedAnswers(entry, ledger, { auto: false, unit }).includes("review"));
  });

  test("the human's pick of the review takes the unit up to review them", () => {
    const picked = recordAnswer(ledger, PUBLISH_GATE, REVIEW_FIRST_LABEL, []);

    assert.equal(parkedRoute(entry, picked, { auto: false, unit })?.route, "merge-review");
  });
});

describe("the open run's G:publish question with files resolved by hand", () => {
  test("offers the review beside publish and keep local", () => {
    const question = gateQuestion(PUBLISH_GATE, { reason: "files resolved by hand", facts: { reviewMerge: true } });

    assert.deepEqual(question.options.map(({ label }) => label), ["publish", "keep local", "redo", REVIEW_FIRST_LABEL]);
  });

  test("offers no review when nothing was resolved by hand", () => {
    const question = gateQuestion(PUBLISH_GATE, { reason: "r", facts: {} });

    assert.equal(question.options.some(({ label }) => label === REVIEW_FIRST_LABEL), false);
  });

  test("the review answer records no approval: it asks for the review, and the question comes back after it", () => {
    const ledger = { seq: 3, gates: {}, needsHuman: { gate: PUBLISH_GATE, reason: "r", askedAt: "2026-12-25T10:00:00.000Z" }, stop: null };

    const answered = recordAnswer(ledger, PUBLISH_GATE, REVIEW_FIRST_LABEL, [], {}, "2026-12-25T10:05:00.000Z");

    assert.equal(answered.needsHuman, null);
    assert.equal(Object.hasOwn(answered.gates, PUBLISH_GATE), false);
    assert.deepEqual(answered.mergeReview, { asked: "human", at: "2026-12-25T10:05:00.000Z" });
    assert.deepEqual(answered.gateWaits, [{ gate: PUBLISH_GATE, askedAt: "2026-12-25T10:00:00.000Z", answeredAt: "2026-12-25T10:05:00.000Z" }]);
  });
});
