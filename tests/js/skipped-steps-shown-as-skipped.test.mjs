// Task 114: a stage skipped because its answer was preset is named as skipped in the band, the pane STEPS and the report,
// never as next or not reached.
import { test } from "node:test";
import assert from "node:assert/strict";
import contract from "../../shared-node/stages-contract.mjs";
import { graphFor, nextStage } from "../../shared-node/stage-graph.mjs";

const TASK_TYPE = "config_change";

// The band's "between steps · next: ..." names the stage nextStage picks, so the rule is tested where it lives.
test("between-steps-skips-preset-intake", () => {
  const graph = graphFor(contract, TASK_TYPE);
  const [intake, firstReal] = graph.stages;
  const ledger = { taskType: TASK_TYPE, stages: [{ name: intake, status: "skipped" }], stage: { name: intake, status: "skipped" } };

  const next = nextStage(graph, ledger);

  assert.equal(intake, "intake", "the graph starts with intake");
  assert.equal(next, firstReal, `with intake skipped the next step is ${firstReal}, not ${next}`);
});

test("steps-list-marks-intake-skipped", () => {
  assert.fail("not implemented: with intake skipped, the pane STEPS row for 'work out the task type' reads as skipped, not as a pending open circle, including at sign-off");
});

test("report-lists-intake-as-skipped", () => {
  assert.fail("not implemented: the ended report lists a skipped intake as skipped, not as 'not reached'");
});

test("unskipped-stage-still-next", () => {
  assert.fail("not implemented: when intake has not run and nothing was preset, the first not-done stage is still shown as next");
});
