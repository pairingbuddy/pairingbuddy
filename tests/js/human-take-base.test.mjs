// pb human take-base (shared-node/auto-route.mjs): the human's own take-in, by a merge, which rewrites no recorded commit,
// so a task's commits do not hold it. The rules here are pure; the CLI wiring is in human-take-base-cli.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { baselineBehind, mendsInRun, takeBaseHold } from "../../shared-node/auto-route.mjs";

const codeRun = (over = {}) => ({ kind: "code", stageActive: false, stageName: "code-tdd", commits: 2, ...over });

test("a code run whose task has commits does not hold the human's take-in", () => {
  assert.equal(takeBaseHold({ run: codeRun(), dirty: [] }), null);
  assert.equal(takeBaseHold({ run: null, dirty: [] }), null);
});

test("a running stage holds it and says to run it again once the stage has finished", () => {
  const why = takeBaseHold({ run: codeRun({ stageActive: true }), dirty: [] });
  assert.match(why, /code-tdd is running/);
  assert.match(why, /pb(\.mjs)? human take-base again/);
});

test("a dirty tree holds it and names the files to commit or remove", () => {
  const why = takeBaseHold({ run: codeRun(), dirty: ["a.txt", "b.txt"] });
  assert.match(why, /dirty/);
  assert.match(why, /a\.txt, b\.txt/);
  assert.match(why, /pb(\.mjs)? human take-base again/);
});

test("conflicts a take-in left marked are mended inside a code run whose task has commits", () => {
  assert.equal(mendsInRun({ run: codeRun(), marked: ["x.txt"] }), true);
});

test("no mend in the run with nothing marked, no task commit, a stage running, or another kind of run", () => {
  assert.equal(mendsInRun({ run: codeRun(), marked: [] }), false);
  assert.equal(mendsInRun({ run: codeRun({ commits: 0 }), marked: ["x.txt"] }), false);
  assert.equal(mendsInRun({ run: codeRun({ stageActive: true }), marked: ["x.txt"] }), false);
  assert.equal(mendsInRun({ run: codeRun({ kind: "publish" }), marked: ["x.txt"] }), false);
  assert.equal(mendsInRun({ run: null, marked: ["x.txt"] }), false);
});

test("the baseline is behind when a base merge HEAD holds is not under the baseline's head", () => {
  const holds = (sha, of) => sha === "old" && of === "b1";
  assert.equal(baselineBehind({ baselineHead: "b1", merges: ["old", "new"], holds }), true);
  assert.equal(baselineBehind({ baselineHead: "b1", merges: ["old"], holds }), false);
});

test("no baseline recorded yet is never behind", () => {
  assert.equal(baselineBehind({ baselineHead: undefined, merges: ["new"], holds: () => false }), false);
});
