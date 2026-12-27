// A Mend (the task pb writes to resolve a base merge's conflicts, or to make a suite a merge left red pass again) brings
// no new behaviour, so it never takes a route that needs a new failing test. Live: a Mend whose merge left only a type
// check red was sent to intake as a bug fix, and the build had no test to write: the placeholders step returned no rows
// three times and the stage stopped step-failed. The rule: a red suite at a Mend's safety net goes to the fixer first,
// whatever commit turned it red, and the safety net judges the fix; once that stalls, a red that names no test goes on as
// a doubt at G:publish. Against the real CLI.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { loadStages } from "../../shared-node/stages.mjs";
import { graphFor } from "../../shared-node/stage-graph.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";
import { ROOT, makeRepo, pb } from "./cli-repo-fixture.mjs";

const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const NET = "code-safety-net";
const CONFLICT_MEND = "Mend 1 in Widgets: resolve the conflicts the merge of batch-queue left at abc1234";
const SUITE_MEND = "Mend 2 in Widgets: the full suite fails at HEAD abc1234";
const TYPECHECK = "src/widget.ts(4,3): error TS2322: Type 'string' is not assignable to type 'number'.";
const typecheckRed = (attempt = 1) => ({ stage: NET, attempt, passed: false, runs: [{ runner: "lint", argv: ["npm", "run", "typecheck"], exitCode: 2, timedOut: false, failures: [], excerpt: TYPECHECK }] });
const testRed = (attempt = 1) => ({ stage: NET, attempt, passed: false, runs: [{ runner: "fake", argv: ["node", "fake.mjs"], exitCode: 1, timedOut: false, failures: ["FAILED tests/test_widget.py::test_batch_fills"], excerpt: "FAILED tests/test_widget.py::test_batch_fills" }] });
const active = (name, attempt = 1) => ({ name, status: "active", runId: "wf_1", attempt, startedAt: null });
const ok = (result) => {
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
};

// A run of `taskType` on `task`, at the safety net, whose full suite at this attempt is `full`.
function netAt(taskType, task, full, ledger = {}) {
  const { stages } = graphFor(loadStages(ROOT), taskType);
  const before = stages.slice(0, stages.indexOf(NET)).map((name) => ({ name, status: "done", attempt: 1 }));
  return makeRepo({ ledger: { taskType, task, stage: active(NET), stages: before, tests: { full }, ...ledger } });
}

for (const [what, taskType, task] of [["a conflict Mend", "code_mend", CONFLICT_MEND], ["a suite Mend", "code_mend", SUITE_MEND]]) {
  test(`a check red at the start of ${what}'s safety net goes to the fixer first, never to intake as a bug fix`, () => {
    const repo = netAt(taskType, task, typecheckRed());

    const back = ok(pb(repo, "stage", "back"));

    assert.equal(back.route, "fix-first");
    assert.deepEqual(back.checks, ["npm run typecheck"]);
    assert.match(back.output, /TS2322/);
    const ledger = repo.ledger();
    assert.equal(ledger.stop, null);
    assert.equal(ledger.taskType, taskType, "the Mend keeps its route");
    assert.equal(ledger.task, task, "no bug-fix line is written into it");
  });
}

test("a failing test at a Mend's safety net goes to the fixer first too", () => {
  const repo = netAt("code_mend", CONFLICT_MEND, testRed());

  const back = ok(pb(repo, "stage", "back"));

  assert.equal(back.route, "fix-first");
  assert.equal(repo.ledger().taskType, "code_mend");
});

// The fixer's try did not turn the check green: the same red at the same HEAD at the next start.
function sameRedAgain(repo, full) {
  ok(pb(repo, "stage", "back"));
  const ledger = repo.ledger();
  writeLedger(ledgerPathOf(repo), { ...ledger, stage: active(NET, 2), stages: ledger.stages, tests: { ...ledger.tests, full: { ...full, attempt: 2 } } });
}

test("a check still red after the fixer at a Mend names no test to write: the stage goes on with it, a doubt at G:publish", () => {
  const repo = netAt("code_mend", CONFLICT_MEND, typecheckRed());
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "Widgets", questions: [] }));
  sameRedAgain(repo, typecheckRed(2));

  const back = ok(pb(repo, "stage", "back"));

  assert.equal(back.goOn, true, "the stage goes on");
  assert.equal(back.to, undefined, "nothing goes to intake");
  const ledger = repo.ledger();
  assert.equal(ledger.stop, null);
  assert.equal(ledger.taskType, "code_mend");
  const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  assert.deepEqual(unit.questions.map(({ gate }) => gate), ["G:publish"]);
  assert.match(JSON.stringify(unit.questions[0]), /typecheck/);
});

test("a test still failing after the fixer at a Mend goes to intake as a bug fix, naming it", () => {
  const repo = netAt("code_mend", CONFLICT_MEND, testRed());
  sameRedAgain(repo, testRed(2));

  const back = ok(pb(repo, "stage", "back"));

  assert.equal(back.to, "intake");
  assert.match(repo.ledger().task, /test_batch_fills/);
});

test("a red start of a task that is no Mend, with no commit of pb's own behind it, still goes to intake as a bug fix", () => {
  const repo = netAt("refactoring", "Refactor the widget queue: share the batch check", typecheckRed());

  const back = ok(pb(repo, "stage", "back"));

  assert.equal(back.to, "intake");
});
