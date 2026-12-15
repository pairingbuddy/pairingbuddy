// Scenario: remap-commits-rule. Pure remapCommits({ recorded, range, foreignMerges }) maps each recorded commit to its rebased
// counterpart or throws UnitStatusRefused. No I/O. Titles are the test case ids from .pairingbuddy/scenarios.json.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { keptByMerge, remapCommits } from "../../shared-node/rebase-map.mjs";
import { UnitStatusRefused } from "../../shared-node/unit-status.mjs";

describe("remap-commits-rule", () => {
  test("remap-maps-by-patch-id", () => {
    const recorded = [
      { sha: "old1", patchId: "p1" },
      { sha: "old2", patchId: "p2" },
    ];
    const range = [
      { sha: "new1", patchId: "p1" },
      { sha: "new2", patchId: "p2" },
    ];

    const { mapping } = remapCommits({ recorded, range, foreignMerges: [] });

    assert.deepEqual(mapping, { old1: "new1", old2: "new2" }, "each recorded sha maps to the range sha with the same patch-id");
  });

  test("remap-keeps-same-sha", () => {
    const recorded = [
      { sha: "keep1", patchId: "p1" },
      { sha: "keep2", patchId: null },
    ];
    const range = [
      { sha: "keep1", patchId: "p9" },
      { sha: "keep2", patchId: "changed" },
    ];

    const { mapping } = remapCommits({ recorded, range, foreignMerges: [] });

    assert.deepEqual(mapping, { keep1: "keep1", keep2: "keep2" }, "a recorded sha present in the range maps to itself, whatever its patch-id");
  });

  test("remap-duplicate-patch-id-uses-first-unused", () => {
    const recorded = [
      { sha: "old1", patchId: "same" },
      { sha: "old2", patchId: "same" },
    ];
    const range = [
      { sha: "new1", patchId: "same" },
      { sha: "new2", patchId: "same" },
    ];

    const { mapping } = remapCommits({ recorded, range, foreignMerges: [] });

    assert.deepEqual(mapping, { old1: "new1", old2: "new2" }, "two recorded commits sharing a patch-id map to two distinct range commits, each used once");
  });

  test("remap-same-sha-wins-over-earlier-patch-id", () => {
    const recorded = [
      { sha: "X", patchId: "p1" },
      { sha: "Y", patchId: "p1" },
    ];
    const range = [
      { sha: "Y", patchId: "p1" },
      { sha: "Z", patchId: "p1" },
    ];

    const { mapping } = remapCommits({ recorded, range, foreignMerges: [] });

    assert.deepEqual(mapping, { X: "Z", Y: "Y" }, "the recorded commit kept at its sha claims that range commit, so an earlier recorded commit sharing its patch-id maps to the other one and no range commit is used twice");
  });

  test("remap-refuses-a-merge-of-something-other-than-the-base", () => {
    const recorded = [{ sha: "old1", patchId: "p1" }];
    const range = [{ sha: "new1", patchId: "p1" }];
    const foreignMerges = ["mergeSha9"];

    const sut = () => remapCommits({ recorded, range, foreignMerges });

    assert.throws(sut, UnitStatusRefused, "a merge in the range refuses with UnitStatusRefused");
    assert.throws(sut, { message: /mergeSha9[\s\S]*git reset --keep mergeSha9~1/ }, "the refusal names the merge sha and how to undo it");
  });

  test("remap-refuses-unmatched-recorded", () => {
    const recorded = [
      { sha: "old1", patchId: "p1" },
      { sha: "changedSha7", patchId: "p2" },
    ];
    const range = [{ sha: "new1", patchId: "p1" }];

    const sut = () => remapCommits({ recorded, range, foreignMerges: [] });

    assert.throws(sut, UnitStatusRefused, "a recorded commit with no same-sha or same-patch-id range commit refuses with UnitStatusRefused");
    assert.throws(sut, { message: /changedSha7/ }, "the refusal names the recorded commit that no range commit matches");
  });

  test("remap-adopts-unrecorded-range-commit", () => {
    const recorded = [{ sha: "old1", patchId: "p1" }];
    const range = [
      { sha: "new1", patchId: "p1" },
      { sha: "extraSha5", patchId: "p5" },
    ];

    const { mapping, adopted } = remapCommits({ recorded, range, foreignMerges: [] });

    assert.deepEqual(mapping, { old1: "new1" }, "the recorded commit maps by patch-id as before");
    assert.deepEqual(adopted, ["extraSha5"], "a range commit no recorded commit matched is adopted, not refused: a human made it between runs");
  });

  test("remap-refuses-reordered-recorded-commits", () => {
    const recorded = [
      { sha: "old1", patchId: "p1" },
      { sha: "old2", patchId: "p2" },
    ];
    const range = [
      { sha: "new2", patchId: "p2" },
      { sha: "new1", patchId: "p1" },
    ];

    const sut = () => remapCommits({ recorded, range, foreignMerges: [] });

    assert.throws(sut, UnitStatusRefused, "recorded commits found out of their order mean the recorded history was rewritten, so it refuses");
    assert.throws(sut, { message: /order/i }, "the refusal says the recorded commits are out of order");
  });

  test("remap-null-patch-id-never-matches", () => {
    const recorded = [{ sha: "nullOld3", patchId: null }];
    const range = [{ sha: "nullNew3", patchId: null }];

    const sut = () => remapCommits({ recorded, range, foreignMerges: [] });

    assert.throws(sut, UnitStatusRefused, "a null patch-id never matches another null patch-id, so a different-sha recorded commit refuses with UnitStatusRefused");
    assert.throws(sut, { message: /nullOld3/ }, "the refusal names the recorded commit whose null patch-id could not match");
  });
});

test("commits that keep their sha are never out of order, however they were recorded", () => {
  const commit = (sha) => ({ sha, patchId: `p-${sha}` });

  const { mapping, adopted } = remapCommits({ recorded: [commit("b"), commit("c"), commit("a")], range: [commit("a"), commit("b"), commit("c")] });

  assert.deepEqual(mapping, { a: "a", b: "b", c: "c" });
  assert.deepEqual(adopted, []);
});

test("a base taken in by a merge keeps every recorded commit, so nothing is remapped", () => {
  const onHead = new Set(["a", "b"]);

  assert.equal(keptByMerge({ recorded: ["a", "b"], headContains: (sha) => onHead.has(sha) }), true);
  assert.equal(keptByMerge({ recorded: ["a", "gone"], headContains: (sha) => onHead.has(sha) }), false, "a commit HEAD lost was rewritten");
  assert.equal(keptByMerge({ recorded: [], headContains: () => false }), true, "no recorded commit has nothing to remap");
});

test("the refusal for an unmatched commit names the merge pb takes as it is", () => {
  const sut = () => remapCommits({ recorded: [{ sha: "lost", patchId: "p1" }], range: [], mergeCommand: "git merge origin/main" });

  assert.throws(sut, { message: /git reset --keep ORIG_HEAD[\s\S]*git merge origin\/main[\s\S]*pb unit status/ });
});
