// A real report that piled up: pb's own build ran five plan tasks in one unit, and the report of the fifth listed 122
// things under NEEDS YOU, nearly all of them other tasks' findings and doubts the human had already answered.
// fixtures/piled-up-needs-you.json keeps that unit's runs (their left findings by gist, their set-aside doubts and the
// tests that passed first) and the unit's questions as they stood.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { needsYou } from "../../shared-node/needs-you.mjs";
import { taskRuns } from "../../shared-node/task-runs.mjs";

const PILED = JSON.parse(readFileSync(new URL("./fixtures/piled-up-needs-you.json", import.meta.url), "utf8"));

// Each fixture run as taskRuns reads a kept run.
const runOf = (run) => ({ ledger: { runId: run.runId, kind: run.kind, task: run.task, stage: { name: "code-safety-net", startedAt: run.startedAt }, stages: [{ name: "intake", startedAt: run.startedAt }] }, unit: run.unit, endedAt: run.endedAt ?? undefined, fixture: run });
const RUNS = PILED.runs.map(runOf);
const unit = { questions: PILED.questions };

// The entries the report hands needs-you for a task's runs, in its order (report.mjs needsYouSection).
function entriesOf(runs) {
  return runs.flatMap(({ fixture }, i) => [
    ...fixture.findingsLeft.map((finding) => ({ kind: "finding", key: `${finding.gist} ${finding.where ?? ""}`, label: finding.gist, stage: finding.stage, round: i * 1000 + 1, ...(fixture.taskEnd ? { taskEnded: fixture.taskEnd === "auto" ? "auto" : "human" } : {}) })),
    ...fixture.deferred.map((doubt) => ({ kind: "deferred", key: doubt.ambiguity, label: doubt.ambiguity, ambiguity: doubt.ambiguity })),
    ...fixture.covered.map((test) => ({ kind: "covered", key: test.id, label: test.id, id: test.id, ...(test.guard ? { guard: test.guard } : {}) })),
  ]);
}

const reportOf = (runId) => taskRuns({ ledger: RUNS.find((run) => run.ledger.runId === runId).ledger, kept: RUNS });

describe("the piled-up report of pb's own build", () => {
  test("before: joining every run of the unit put five tasks' entries into one NEEDS YOU", () => {
    assert.equal(entriesOf(RUNS).length, 57 + 13 + 50, "57 findings left, 13 set-aside doubts, 50 tests that passed first");
  });

  test("the fifth task's report joins its own run only", () => {
    assert.deepEqual(reportOf(PILED.liveRunId).map((run) => run.fixture.task), ["Task 115d2: Unit end works from the unit's worktree"]);
  });

  test("the fifth task's NEEDS YOU is one line for its tests that passed first", () => {
    const { items } = needsYou(entriesOf(reportOf(PILED.liveRunId)), { unit });

    assert.deepEqual(items.map(({ kind, count }) => [kind, count]), [["covered-group", 11]]);
  });

  test("the first task's report keeps the one doubt still open and folds the rest", () => {
    const first = RUNS.find((run) => run.fixture.task.startsWith("Task 115a:"));
    const { items, resolved } = needsYou(entriesOf(reportOf(first.ledger.runId)), { unit });

    assert.deepEqual(items.map(({ kind, count, label }) => [kind, count ?? label.slice(0, 40)]), [
      ["findings-left", 11],
      ["deferred", "Should worktree_root move into DEFAULTS "],
      ["covered-group", 11],
    ]);
    assert.equal(resolved.length, 9, "the nine doubts the human answered since");
    assert.ok(resolved.every(({ why }) => why === "you answered it"));
  });
});
