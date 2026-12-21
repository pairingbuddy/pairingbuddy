// Scenario: an answer about a task is written into the task itself. pb adds one line, "The human decided: <question> →
// <answer>", to the open run's task and to the plan's text of that unticked task, so every reader (a stage, the test-count
// guard, a reopened run) reads the one task text, and the answer counts as a change. Live: the human approved removing
// duplicate tests from /pb-questions, the test-count guard read only the task text and stopped the task again.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { makeRepo, pb, pbWithEnv, ROOT, writePlan } from "./cli-repo-fixture.mjs";
import { gatesFor } from "../../shared-node/gates.mjs";
import { parsePlan } from "../../shared-node/plan.mjs";
import { nextAction } from "../../shared-node/next-action.mjs";
import { readStageInputs } from "../../shared-node/stage-inputs.mjs";
import { loadStages } from "../../shared-node/stages.mjs";
import { shrinkProblems } from "../../shared-node/suite-shrink.mjs";
import { addTypedNote } from "../../shared-node/typed-record.mjs";

const TITLE = "Task 2: Tidy the reader tests";
const TASK = `${TITLE}\n\nKeep all tests.`;
const ASKED = "Keep all tests, though two of them are duplicates?";
const LINE = "The human decided: Keep all tests, though two of them are duplicates? → remove the duplicate tests";
const PLAN = ["## Tasks", "### T1: tracer", "#### PR: T1a Reader", `- [ ] **${TITLE}**`, "  Keep all tests.", "- [ ] **Task 3: Next**", "  body", ""].join("\n");

function repoAsked() {
  const repo = makeRepo({ ledger: { runId: "run-1", task: TASK, plan: { path: "docs/plan.md", title: TITLE } } });
  writePlan(repo, PLAN);
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a Reader", plan: "docs/plan.md", tasks: [], commits: [], questions: [{ gate: "G:task-end", task: TITLE, step: "a reviewer", ambiguity: ASKED }] }));
  return repo;
}

const planText = (repo) => readFileSync(join(repo.dir, "docs", "plan.md"), "utf8");
const fewer = (task) => shrinkProblems({ baseline: { runs: [{ runner: "fake", count: 12 }] }, runs: [{ runner: "fake", count: 10 }], task, config: { runners: { fake: {} } } });

test("the human's answer is written into the task: the count guard, the next stage, the plan and a reopened run all read it", () => {
  const repo = repoAsked();
  const taskJson = join(repo.dir, ".pairingbuddy", "task.json");
  writeFileSync(taskJson, JSON.stringify({ description: TITLE, context: "Keep all tests.", run_id: "run-1" }));
  const before = readStageInputs(repo.dir, repo.ledger().task).task;
  assert.equal(fewer(repo.ledger().task).length, 1, "with no answer the guard refuses the shrink");

  const { code, stderr } = pb(repo, "human", "answer", "1", "remove", "the", "duplicate", "tests");

  assert.equal(code, 0, stderr);
  const task = repo.ledger().task;
  assert.equal(task, `${TASK}\n\n${LINE}`);
  assert.deepEqual(fewer(task), [], "the test-count guard accepts the approved removal");
  assert.ok(JSON.parse(readFileSync(taskJson, "utf8")).context.endsWith(LINE), "the run's task.json has it");
  const starting = { ...repo.ledger(), stage: { name: "code-scenarios", status: "active", runId: null, attempt: 2, startedAt: new Date().toISOString() } };
  const args = JSON.parse(/with the args (\{.*?\})\. /.exec(nextAction(loadStages(ROOT), starting, repo.dir, ROOT))?.[1] ?? "null");
  assert.ok(args?.task?.description.endsWith(LINE), "the next stage's args carry it");
  assert.notEqual(readStageInputs(repo.dir, task).task, before, "the answer is a change for the futile-rerun rule");
  const reopened = parsePlan(planText(repo)).units[0].tasks.find(({ title }) => title === TITLE);
  assert.ok(reopened.body.endsWith(LINE), `a reopened run has it: ${reopened.body}`);
  assert.equal(parsePlan(planText(repo)).units[0].tasks[1].body, "body", "no other task changes");
});

test("words the human typed at a stop are written into the task the same way", () => {
  const repo = repoAsked();
  const stopped = { ...repo.ledger(), stop: { code: "commit-plan-unusable", reason: "r", why: ASKED, seq: 1 } };

  addTypedNote(repo.dir, stopped, "remove the duplicate tests", gatesFor(loadStages(ROOT), "new_feature"));

  assert.ok(repo.ledger().task.endsWith(LINE));
  assert.match(planText(repo), /The human decided: .* → remove the duplicate tests/);
});

test("pb's own answer under auto (--recommend) is written into the task, marked as pb's", () => {
  const RED = { code: "tests-red", reason: "tests-red: 12 tests outside the task fail", seq: 7, why: "the same tests still fail" };
  const repo = makeRepo({ ledger: { task: TASK, plan: { path: "docs/plan.md", title: TITLE }, stage: { name: "code-tdd", status: "active", runId: "wf_1", attempt: 3, startedAt: null }, stages: [], stop: RED, stopsCleared: { "code-tdd": 2 } } });
  writePlan(repo, PLAN);
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a Reader", plan: "docs/plan.md", tasks: [], commits: [], questions: [] }));

  const { code, stderr } = pbWithEnv(repo, { PAIRINGBUDDY_GATE_POLICY: "auto" }, "question", "add", "--recommend", "drop the duplicates", "--text", "Two tests repeat each other.");

  assert.equal(code, 0, stderr);
  assert.match(repo.ledger().task, /\n\npb decided under auto: Two tests repeat each other\. Recommended: drop the duplicates → Do as recommended: drop the duplicates$/);
});
