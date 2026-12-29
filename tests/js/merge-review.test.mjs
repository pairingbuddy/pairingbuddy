// The review of the files resolved by hand in a merge of the unit's base: a Mend task that reviews only those files with
// the code mend lenses, recorded as reviewed at its head once it ends, so G:publish under auto passes and drafts. Under
// auto, and when the human picks it at G:publish, the route names that review in place of a wait on the human.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { handResolved } from "../../shared-node/publish.mjs";
import { isMergeReviewTitle, mergeNeedingReview, mergesNeedingReview, mergeReviewTask, reviewedMergesOf, withMendReviewedMerges, withMergeReviewed } from "../../shared-node/unit-end.mjs";
import { REVIEW_CHOICE, mergeReviewCause, parkedAnswers, parkedRoute, parkedWait } from "../../shared-node/parked-view.mjs";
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

// Live: three merges each waited for the Mend before it to end before pb found it. One review covers them all.
describe("one review for every merge waiting on one", () => {
  const THIRD = "c".repeat(40);
  const second = { sha: OTHER, resolved: ["src/c.mjs"] };

  test("every merge with files resolved by hand and no review, in order", () => {
    const unit = { baseMerges: [merged(), { sha: THIRD, resolved: [] }, second] };

    assert.deepEqual(mergesNeedingReview(unit, ["Task A"]).map(({ sha }) => sha), [SHA, OTHER]);
  });

  test("none once a review task names them", () => {
    const unit = { baseMerges: [merged(), second] };
    const { title } = mergeReviewTask("Export", 1, [merged(), second]);

    assert.deepEqual(mergesNeedingReview(unit, [title]), []);
  });

  test("a merge only pb resolved (its own CHANGELOG union) needs no review", () => {
    const unit = { baseMerges: [{ sha: SHA, resolved: [], pbResolved: ["CHANGELOG.md"] }] };

    assert.deepEqual(mergesNeedingReview(unit, []), []);
    assert.equal(handResolved(unit), null);
  });

  test("the task names each merge and lists its files under it", () => {
    const { title, text } = mergeReviewTask("Export", 3, [merged(), second]);

    assert.equal(title, `Mend 3 in Export: review the files resolved by hand in the merges at ${SHA.slice(0, 7)}, ${OTHER.slice(0, 7)}`);
    assert.ok(isMergeReviewTitle(title));
    assert.match(text, new RegExp(`${SHA.slice(0, 7)}[^\\n]*src/a\\.mjs, src/b\\.mjs`));
    assert.match(text, new RegExp(`${OTHER.slice(0, 7)}[^\\n]*src/c\\.mjs`));
  });

  test("the task's title names its merges back", () => {
    const unit = { baseMerges: [merged(), second] };
    const { title } = mergeReviewTask("Export", 3, [merged(), second]);

    assert.deepEqual(reviewedMergesOf(unit, title).map(({ sha }) => sha), [SHA, OTHER]);
  });

  test("its end records every merge it names as reviewed", () => {
    const unit = { baseMerges: [merged(), second] };
    const { title } = mergeReviewTask("Export", 1, [merged(), second]);

    const after = withMergeReviewed(unit, title, THIRD);

    assert.deepEqual(after.baseMerges.map(({ reviewed }) => reviewed), [{ head: THIRD }, { head: THIRD }]);
    assert.equal(handResolved(after), null);
  });

  // A merge made after the task was written (pb run open took the moved base in) joins the open review: its snapshot
  // gave the lenses that merge's files too, so its end records it beside the ones the title names.
  test("its end also records the merges its review was given beyond its title", () => {
    const unit = { baseMerges: [merged(), second] };
    const { title } = mergeReviewTask("Export", 1, merged());

    const after = withMergeReviewed(unit, title, THIRD, [], [OTHER]);

    assert.deepEqual(after.baseMerges.map(({ reviewed }) => reviewed), [{ head: THIRD }, { head: THIRD }]);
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

// A Mend that resolved a merge's conflicts by hand reviewed that very resolution with its own safety net: the merge commit
// is in the task's own diff and the merge's files are in the review's subject. Its end records the merge reviewed, so no
// second Mend reviews the same files again (live: one was added after every conflict Mend).
describe("a Mend whose own safety net reviewed the resolution", () => {
  const MEND = "Mend 2 in Export: resolve the conflicts the merge of origin/main left at aaaaaaa";
  const SEEN = { stage: "safety-net", attempt: 1, lenses: ["code_mend"], unreviewed: [] };
  const facts = (over = {}) => ({ title: MEND, head: OTHER, inTask: [SHA], files: ["src/a.mjs", "src/b.mjs", "src/c.mjs"], safetyNet: SEEN, ...over });

  test("records the merge reviewed at the task's head, so no review task is added for it", () => {
    const unit = { baseMerges: [merged()] };

    const after = withMendReviewedMerges(unit, facts());

    assert.deepEqual(after.baseMerges[0].reviewed, { head: OTHER });
    assert.deepEqual(mergesNeedingReview(after, []), []);
    assert.equal(handResolved(after), null);
  });

  const unchanged = {
    "a merge file the review's subject did not hold": facts({ files: ["src/a.mjs"] }),
    "a merge outside the task's own commits": facts({ inTask: [] }),
    "lenses that could not see their subject": facts({ safetyNet: { ...SEEN, unreviewed: ["code_mend"] } }),
    "no safety-net review at all": facts({ safetyNet: undefined }),
    "a task that is no Mend": facts({ title: "Task 3: export the table" }),
  };
  for (const [what, given] of Object.entries(unchanged)) {
    test(`leaves the merge unreviewed with ${what}`, () => {
      const unit = { baseMerges: [merged()] };

      assert.equal(withMendReviewedMerges(unit, given), unit);
    });
  }

  test("a merge reviewed already keeps its first record", () => {
    const unit = { baseMerges: [merged({ reviewed: { head: SHA } })] };

    assert.equal(withMendReviewedMerges(unit, facts()), unit);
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

  // Progress rule 4: what no review settles is a doubt the draft carries, never a wait on the human under auto.
  test("once per head: taken up for it at this head already, it goes out as a draft that carries the doubt", () => {
    const offered = { ...entry, offered: [mergeReviewCause(entry, undefined)] };

    assert.equal(parkedRoute(offered, ledger, { auto: true, unit })?.route, "auto-publish");
  });

  test("with no plan to hold the review task, it goes out as a draft that carries the doubt", () => {
    assert.equal(parkedRoute(entry, ledger, { auto: true, unit: { ...unit, plan: null } })?.route, "auto-publish");
  });

  test("a fix branch publishing would force-push stays the human's", () => {
    assert.equal(parkedRoute(entry, ledger, { auto: true, unit, rewritten: "publishing fix force-pushes it" }), null);
  });

  // Progress rule 2: what git says at HEAD decides it, never a stored record of an earlier rebase.
  test("a fix branch whose push only adds commits is taken up, whatever a stored rebase record says", () => {
    const fix = { ...unit, fixOf: "https://example.invalid/pr/1", branch: "fix", rebased: { onto: "main", parentFrom: SHA, parentTo: OTHER, headBefore: SHA } };

    assert.equal(parkedRoute(entry, ledger, { auto: true, unit: fix, rewritten: null })?.route, "merge-review");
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
