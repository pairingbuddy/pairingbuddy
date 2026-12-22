// A plan's base branch: git branch work is pb's, never a [HUMAN] task. A plan names its base with one line, and pb creates
// it, merges the trunk into it and lands it, each once the human types its line. The rules, with no repo; the CLI is
// tested in plan-base-cli.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";

import { baseStep, baseStepWords, isBranchWork, planBaseOf } from "../../shared-node/plan-base.mjs";
import { targetBranch } from "../../shared-node/publish.mjs";

test("a plan names its base branch with a Base branch line, and its landing PR with a Base PR line", () => {
  const text = "# Plan: Widgets\n\nBase branch: feature/widgets\nBase PR: https://github.com/example/repo/pull/9\n\n## Tasks\n";

  assert.deepEqual(planBaseOf(text), { branch: "feature/widgets", pr: "https://github.com/example/repo/pull/9" });
  assert.equal(planBaseOf("# Plan\n\n## Tasks\n"), null);
  assert.deepEqual(planBaseOf("# Plan\n\nBase branch: feature/widgets\n"), { branch: "feature/widgets", pr: null });
});

// A trunk that moved on is no line for the human to type each time: units open on the base as it is, and the trunk comes
// in when the base lands.
test("while code is left, the base is created first and then left as it is; once the code is done it lands once", () => {
  const at = (facts) => baseStep({ codeLeft: 1, onRemote: true, behind: false, ahead: false, landed: false, ...facts });

  assert.equal(at({ onRemote: false }), "create");
  assert.equal(at({ behind: true }), null, "a moved trunk asks nothing");
  assert.equal(at({}), null);
  assert.equal(at({ codeLeft: 0, ahead: true }), "land");
  assert.equal(at({ codeLeft: 0, ahead: true, landed: true }), null, "a landing PR already opened is not opened again");
  assert.equal(at({ codeLeft: 0, ahead: false }), null, "nothing to land");
});

test("each step says plainly what pb pushes", () => {
  const words = (step) => baseStepWords(step, { branch: "feature/widgets", trunk: "main", remote: "origin" });

  assert.match(words("create"), /creates feature\/widgets from main and pushes it to origin/);
  assert.match(words("land"), /pull request from feature\/widgets into main/);
});

test("a [HUMAN] task about creating, pushing or merging a branch, or the PR base, is branch work; a staging check alone is not", () => {
  assert.equal(isBranchWork("[HUMAN] Create the feature branch", "Create feature/widgets from main and push it."), true);
  assert.equal(isBranchWork("[HUMAN] Take main in", "Merge main into the feature branch."), true);
  assert.equal(isBranchWork("[HUMAN] Point the PR base at the feature branch", ""), true);
  assert.equal(isBranchWork("[HUMAN] Check the widgets in staging", "Load the sample data in staging and check the page."), false);
});

test("a plan unit opens its pull request into the plan's base, even where pr.base_branch names the trunk", () => {
  assert.equal(targetBranch({ pr: { base_branch: "main" } }, { base: "feature/widgets", planBase: "feature/widgets" }), "feature/widgets");
  assert.equal(targetBranch({ pr: { base_branch: "main" } }, { base: "main" }), "main");
});
