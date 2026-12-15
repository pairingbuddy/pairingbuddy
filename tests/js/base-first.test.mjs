// Base first (shared-node/auto-route.mjs): a code run takes the unit's moved base in before its task's first commit, so
// the task builds and runs its suites on the base as it is now; once the task has a commit, the branch stays until task end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { baseHold, takesBaseFirst } from "../../shared-node/auto-route.mjs";

const codeRun = (over = {}) => ({ kind: "code", stageActive: false, stageName: "intake", commits: 0, ...over });
const yes = () => true;
const no = () => false;

test("no run open holds nothing", () => {
  assert.equal(baseHold(null), null);
});

test("a code run with no commit of its own and no stage running holds nothing", () => {
  assert.equal(baseHold(codeRun()), null);
});

test("a code run whose task has commits holds the branch and says why", () => {
  const why = baseHold(codeRun({ commits: 2 }));
  assert.match(why, /code run is open/);
  assert.match(why, /2 commits of its own/);
  assert.match(why, /after the task ends/);
});

test("a running stage holds the branch, in a code run or a publish run", () => {
  assert.match(baseHold(codeRun({ stageActive: true, stageName: "code-tdd" })), /code-tdd is running/);
  assert.match(baseHold({ kind: "publish", stageActive: true, stageName: "pr-draft", commits: 0 }), /pr-draft is running/);
});

test("a publish run with no stage running holds nothing", () => {
  assert.equal(baseHold({ kind: "publish", stageActive: false, stageName: "pr-draft", commits: 0 }), null);
});

test("a code run with no commit takes a moved base in first, on a clean tree", () => {
  assert.equal(takesBaseFirst({ run: codeRun(), baseMoved: yes, treeClean: yes }), true);
});

test("nothing to take in when the base has not moved, the tree is dirty, or the task has a commit", () => {
  assert.equal(takesBaseFirst({ run: codeRun(), baseMoved: no, treeClean: yes }), false);
  assert.equal(takesBaseFirst({ run: codeRun(), baseMoved: yes, treeClean: no }), false);
  assert.equal(takesBaseFirst({ run: codeRun({ commits: 1 }), baseMoved: yes, treeClean: yes }), false);
  assert.equal(takesBaseFirst({ run: codeRun({ stageActive: true }), baseMoved: yes, treeClean: yes }), false);
});

test("a publish run or no run is not a code run's first stage", () => {
  assert.equal(takesBaseFirst({ run: { kind: "publish", stageActive: false, commits: 0 }, baseMoved: yes, treeClean: yes }), false);
  assert.equal(takesBaseFirst({ run: null, baseMoved: yes, treeClean: yes }), false);
});

test("git is read only when the run could take the base in", () => {
  const boom = () => assert.fail("read git for a run that holds the branch");
  assert.equal(takesBaseFirst({ run: codeRun({ commits: 1 }), baseMoved: boom, treeClean: boom }), false);
});
