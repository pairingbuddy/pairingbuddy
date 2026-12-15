// What a run does about conflicts a base merge left marked (shared-node/auto-route.mjs conflictRunStep): one rule for every
// place that hands out a run for them and every place that could end one, so they can never disagree again (live,
// 2026-12-16: pb named a Mend code run, and its own base-first step ended that run at once, every time).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFLICT_TASKS, PARK, conflictRoute, conflictRunStep, takeBaseHold, takesBaseFirst } from "../../shared-node/auto-route.mjs";

const codeRun = (over = {}) => ({ kind: "code", stageActive: false, stageName: "intake", commits: 0, ...over });
const marked = ["same.txt"];
const yes = () => true;

test("nothing marked, nothing to do", () => {
  assert.equal(conflictRunStep({ run: codeRun(), marked: [] }), null);
});

test("a code run with conflicts marked mends them inside the run before its next stage, with or without commits", () => {
  assert.equal(conflictRunStep({ run: codeRun(), marked }), "mend");
  assert.equal(conflictRunStep({ run: codeRun({ commits: 2 }), marked }), "mend");
});

test("only the take-in that just left them ends a code run with nothing of its own, so the mend task comes first", () => {
  assert.equal(conflictRunStep({ run: codeRun(), marked, madeNow: true }), "end");
  assert.equal(conflictRunStep({ run: codeRun({ commits: 1 }), marked, madeNow: true }), "mend");
});

test("a running stage, a publish run or no run is not this rule's", () => {
  assert.equal(conflictRunStep({ run: codeRun({ stageActive: true }), marked }), null);
  assert.equal(conflictRunStep({ run: { ...codeRun(), kind: "publish" }, marked }), null);
  assert.equal(conflictRunStep({ run: null, marked }), null);
});

test("no base is taken in on top of conflicts still marked: they are mended first", () => {
  assert.equal(takesBaseFirst({ run: codeRun(), baseMoved: yes, treeClean: yes, marked }), false);
  assert.match(takeBaseHold({ run: codeRun({ commits: 1 }), dirty: [], marked }), /same\.txt.*mend/s);
});

// The family: every route pb hands out on conflicts leads to a code run opened while they are marked, and that run is
// never ended for them, nor does its first step take a base in on top of them.
test("every conflict route leads to a run that can start", () => {
  for (const inPublishRun of [true, false]) {
    for (const hasPlan of [true, false]) {
      for (const tried of [0, CONFLICT_TASKS - 1]) {
        const route = conflictRoute({ inPublishRun, hasPlan, tried });
        assert.notEqual(route.do, PARK);
        const opened = codeRun();
        assert.equal(takesBaseFirst({ run: opened, baseMoved: yes, treeClean: yes, marked }), false, JSON.stringify(route));
        assert.equal(conflictRunStep({ run: opened, marked }), "mend", JSON.stringify(route));
      }
    }
  }
});
