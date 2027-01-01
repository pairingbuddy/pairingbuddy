// pb never rebases a branch that was pushed or holds a base merge, and never tells anyone to (live, 2026-12-16: a pushed
// unit whose mend was just committed was told to run pb unit rebase, which would rewrite its pull request's history and
// drop the base merge). One rule says how a moved base comes in (takeInWay), and every place that holds or names a take-in
// reads it: the hold on an open run (baseHold) and each recipe pb unit status and pb publish give (unitStatus).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { baseHold, takeInWay } from "../../shared-node/auto-route.mjs";
import { unitStatus } from "../../shared-node/unit-status.mjs";

const codeRun = (over = {}) => ({ kind: "code", stageActive: false, stageName: "intake", commits: 0, ...over });

describe("takeInWay", () => {
  for (const [pushed, merged, way] of [
    [false, false, "rebase"],
    [true, false, "merge"],
    [false, true, "merge"],
    [true, true, "merge"],
  ]) {
    test(`pushed ${pushed}, a base merge ${merged}: ${way}`, () => {
      assert.equal(takeInWay({ pushed, merged }), way);
    });
  }

  // A branch with a commit of its own takes the base in by a merge (live, 2026-12-16: two parked units were rebased and
  // then refused, as docs commits auto-merged differently and lost their match). Its pull request is squash-merged, so a
  // rebase gains nothing for it; only a branch with nothing of its own is moved onto the base.
  test("a branch with a commit of its own is merged, never rebased", () => {
    assert.equal(takeInWay({ pushed: false, merged: false, own: 1 }), "merge");
    assert.equal(takeInWay({ pushed: false, merged: false, own: 0 }), "rebase");
  });

  // orders stacked on widget, and widget was built again on widget-v2, which does not hold where orders left widget: a
  // merge would keep the old widget work widget-v2 dropped, so orders' own commits are moved onto widget-v2.
  test("a replaced base is rebased onto from where the unit left the old one, own commits and all", () => {
    assert.equal(takeInWay({ pushed: false, merged: false, own: 1, replaced: true }), "rebase");
    assert.equal(takeInWay({ pushed: true, merged: false, own: 1, replaced: true }), "merge", "a pushed branch is never rewritten");
    assert.equal(takeInWay({ pushed: false, merged: true, own: 1, replaced: true }), "merge", "nor one holding a base merge");
  });
});

describe("baseHold by way", () => {
  test("a task's commits hold a rebase, which would rewrite them, but not a merge, which rewrites nothing", () => {
    assert.match(baseHold(codeRun({ commits: 1 })), /1 commit of its own/);
    assert.equal(baseHold(codeRun({ commits: 1 }), { way: "merge" }), null);
  });

  test("a running stage holds either way", () => {
    assert.match(baseHold(codeRun({ stageActive: true, stageName: "code-tdd" }), { way: "merge" }), /code-tdd is running/);
  });
});

// Every result of the base-status rule that names a way on, for each kind of unit: a merge-way unit's recipe never names
// a rebase, and a rebase-way unit's still does.
describe("every recipe reads the way", () => {
  const plain = { branch: "unit/a", base: "main", baseSha: "aaa111" };
  const stacked = { ...plain, base: "unit/dep", baseSha: "bbb222", stackedOn: { unit: "Dep", pr: "https://github.com/example/repo/pull/7", branch: "unit/dep" } };
  const fix = { ...plain, fixOf: "https://github.com/example/repo/pull/9", fixBase: "aaa111", baseSha: "fff999" };
  const CASES = {
    "a moved base": { unit: plain, baseTip: "ccc333" },
    "a merged dependency": { unit: stacked, baseTip: "bbb222", dependencyState: "MERGED", unstackedTip: "ddd444" },
    "a fix unit's moved base": { unit: fix, baseTip: "ccc333" },
  };
  for (const [name, over] of Object.entries(CASES)) {
    test(`${name}: merged in when the branch was pushed, never rebased`, () => {
      const result = unitStatus({ remote: "origin", unstackedBase: "main", headContains: () => false, ...over, way: "merge" });

      assert.doesNotMatch(result.recipe, /unit rebase|git rebase/, "no rebase is named as a way on");
      assert.match(result.recipe, /^git merge --no-edit origin\/main$/m);
      assert.match(result.recipe, /pb unit status/);
    });

    test(`${name}: rebased when the branch was never pushed`, () => {
      const result = unitStatus({ remote: "origin", unstackedBase: "main", headContains: () => false, ...over, way: "rebase" });

      assert.match(result.recipe, /^git rebase --onto origin\/main /m);
      assert.doesNotMatch(result.recipe, /force push/i, "a branch never pushed has nothing to force push");
    });
  }
});
