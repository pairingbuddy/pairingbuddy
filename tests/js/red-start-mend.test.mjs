// A stage that needs green tests and finds the suite red, when no build before it left it red (a base take-in, a merge, a
// red inherited from the base), never stops for it. Live: a refactoring took in its base, one suite test went red, and
// the scope stage stopped tests-red at its start ("no earlier step can be run again"); a rework restarted the scope with
// guidance, and it stopped the same way, since guidance never reaches a stage that checks green before doing anything.
// The rule, in pb stage back: such a red is a bug, mended first on the bug-fix route from intake, and the task resumes its
// own type at the stage that found it red once that build ends. Mends that stall leave the suite a doubt at G:publish and
// the stage goes on. Against the real CLI.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { STALL_AFTER } from "../../shared-node/limits.mjs";
import { failingIdsInTask } from "../../shared-node/handoffs.mjs";
import { loadStages } from "../../shared-node/stages.mjs";
import { graphFor, nextStage } from "../../shared-node/stage-graph.mjs";
import { resumeOf } from "../../shared-node/stage-run.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";
import { parkInputs } from "../../shared-node/auto-loop.mjs";
import { ROOT, makeRepo, pb } from "./cli-repo-fixture.mjs";

const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const writeReturn = (repo, key, body) => writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "artifacts", `${key}.json`), JSON.stringify(body));

const TASK = "Refactor the counter module: share the limit check";
const FAILING = "FAILED tests/test_counter.py::test_limit_is_inclusive";
const redFull = (stage, attempt, failures = [FAILING]) => ({ stage, attempt, passed: false, runs: [{ runner: "fake", argv: ["node", "fake.mjs"], exitCode: 1, timedOut: false, failures, excerpt: failures.join("\n") }] });
const active = (name, attempt = 1) => ({ name, status: "active", runId: "wf_1", attempt, startedAt: null });
const ok = (result) => {
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
};

// A run of `taskType` at `stage`, whose full suite at this attempt is red under the inputs of now, with the stages before
// it done.
function redAt(taskType, stage, ledger = {}) {
  const { stages } = graphFor(loadStages(ROOT), taskType);
  const before = stages.slice(0, stages.indexOf(stage)).map((name) => ({ name, status: "done", attempt: 1 }));
  const repo = makeRepo({ ledger: { taskType, task: TASK, stage: active(stage), stages: before, ...ledger } });
  writeLedger(ledgerPathOf(repo), { ...repo.ledger(), tests: { full: { ...redFull(stage, 1), inputs: parkInputs(repo.dir) } } });
  return repo;
}

test("a red suite at a refactoring's scope start is mended first: back to intake as a bug fix, with no stop", () => {
  const repo = redAt("refactoring", "code-refactor-scope");

  const back = ok(pb(repo, "stage", "back"));

  assert.equal(back.to, "intake");
  const ledger = repo.ledger();
  assert.equal(ledger.stop, null, "no stop for the human");
  assert.equal(ledger.stage.status, "failed", "the scope's attempt is void");
  assert.match(ledger.task, /Type: bug_fix \(pb's own:/, "a red suite is a bug to fix: intake classifies nothing");
  assert.deepEqual(failingIdsInTask(ledger.task), ["tests/test_counter.py::test_limit_is_inclusive"], "the failing test goes with it by id");
  assert.equal(ledger.stages.find(({ name }) => name === "intake").status, "redo");
  assert.equal(Object.hasOwn(ledger.gates, "G:type"), false, "G:type comes due again, on the stated bug fix");
  assert.equal(nextStage(graphFor(loadStages(ROOT), ledger.taskType), ledger), "intake");
});

test("once the mend's build ends, the task resumes its own type at the stage that found the suite red", () => {
  const repo = redAt("refactoring", "code-refactor-scope");
  ok(pb(repo, "stage", "back"));
  // The mend ran intake (bug fix, stated), its scenarios and its build.
  const mending = { ...repo.ledger(), taskType: "bug_fix" };

  const resume = resumeOf(mending);

  assert.deepEqual(resume, { taskType: "refactoring", task: TASK });
  const resumed = { ...mending, ...resume, stages: mending.stages.map((entry) => (entry.name === "intake" ? { ...entry, status: "done" } : entry)) };
  assert.equal(nextStage(graphFor(loadStages(ROOT), resumed.taskType), resumed), "code-refactor-scope", "the scope runs again, from green");
  assert.equal(resumeOf(resumed), null, "a task back on its own type resumes nothing");
});

test("pb stage finish of the mend's build puts the run back on the refactoring, with the scope next", () => {
  const repo = redAt("refactoring", "code-refactor-scope");
  ok(pb(repo, "stage", "back"));
  const sent = repo.ledger();
  const done = (name) => ({ name, status: "done", attempt: 1 });
  writeLedger(ledgerPathOf(repo), { ...sent, taskType: "bug_fix", stage: active("code-tdd"), stages: [...sent.stages.filter(({ name }) => name !== "intake"), done("intake"), done("code-scenarios"), { name: "code-tdd", status: "active", attempt: 1 }], checkpoints: [{ step: "placeholders", key: "code-tdd.create-test-placeholders.-.r1.a1", sha: null, committed: false, stage: "code-tdd", attempt: 1 }] });
  writeReturn(repo, "code-tdd.create-test-placeholders.-.r1.a1", { pb_key: "code-tdd.create-test-placeholders.-.r1.a1", ambiguity: "", commit_subject: "x", files_changed: [], tests: [] });
  writeReturn(repo, "code-tdd.verify-test-coverage.-.r1.a1", { pb_key: "code-tdd.verify-test-coverage.-.r1.a1", gaps: [] });

  const finished = ok(pb(repo, "stage", "finish"));

  assert.equal(finished.finished, true);
  const ledger = repo.ledger();
  assert.equal(ledger.taskType, "refactoring");
  assert.equal(ledger.task, TASK);
  assert.equal(nextStage(graphFor(loadStages(ROOT), ledger.taskType), ledger), "code-refactor-scope");
});

// Every stage that needs green at its start, on every route with no build before it: the same one rule. The code mend
// route's safety net hands its red to the fixer first (mend-no-new-test.test.mjs).
describe("every green-at-start stage with no build before it mends a red suite the same way", () => {
  const CASES = [
    ["refactoring", "code-refactor-scope"],
    ["refactoring", "code-safety-net"],
    ["config_change", "code-safety-net"],
    ["conflict_mend", "mend-safety-net"],
  ];
  for (const [taskType, stage] of CASES) {
    test(`${taskType} at ${stage}`, () => {
      const repo = redAt(taskType, stage);

      const back = ok(pb(repo, "stage", "back"));

      assert.equal(back.to, "intake");
      const ledger = repo.ledger();
      assert.equal(ledger.stop, null);
      assert.deepEqual(resumeOf({ ...ledger, taskType: "bug_fix" }), { taskType, task: TASK });
    });
  }

  test("a red suite a build left goes back to that build, as before", () => {
    const repo = redAt("new_feature", "code-safety-net");

    assert.equal(ok(pb(repo, "stage", "back")).to, "code-tdd");
  });
});

test("mends that make no progress leave the suite a doubt at G:publish, and the stage goes on: never a stop", () => {
  const earlier = Array.from({ length: STALL_AFTER - 1 }, (_, seq) => ({ from: "code-refactor-scope", to: "intake", seq, open: 1, resume: { taskType: "refactoring", task: TASK } }));
  const repo = redAt("refactoring", "code-refactor-scope", { sentBack: earlier });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "u1", questions: [] }));

  const back = ok(pb(repo, "stage", "back"));

  const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  assert.deepEqual(unit.questions.map(({ gate }) => gate), ["G:publish"], "the suite is a doubt G:publish lists");
  assert.match(JSON.stringify(unit.questions[0]), /test_limit_is_inclusive/, "naming the failing test");
  assert.equal(back.goOn, true, "the stage goes on");
  assert.equal(back.to, undefined, "nothing is sent back");
  const ledger = repo.ledger();
  assert.equal(ledger.stop, null, "no stop, no park");
  assert.equal(ledger.stage.status, "active");
  assert.equal(ledger.sentBack.length, STALL_AFTER - 1);
});

test("the stage pb went on with finishes on the red suite it was handed, so the task reaches its end and G:publish", () => {
  const net = "code-safety-net";
  const docs = `${net}.update-documentation.-.r1.a1`;
  const earlier = Array.from({ length: STALL_AFTER - 1 }, (_, seq) => ({ from: net, to: "intake", seq, open: 1, resume: { taskType: "refactoring", task: TASK } }));
  const repo = redAt("refactoring", net, { sentBack: earlier, checkpoints: [{ step: "docs", key: docs, sha: null, committed: false, stage: net, attempt: 1 }] });
  writeReturn(repo, docs, { pb_key: docs, ambiguity: "", commit_subject: "docs", files_changed: [] });

  const finished = ok(pb(repo, "stage", "finish"));

  assert.equal(finished.finished, true);
  assert.equal(repo.ledger().stop, null);
});
