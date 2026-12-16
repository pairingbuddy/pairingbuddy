import { test } from "node:test";
import assert from "node:assert/strict";
// Loaded dynamically so a missing module fails each test on its assertion, not the whole file at load.
const s8 = await import("../smoke/s8.mjs").catch(() => ({}));

// Tests for the pure assertion helpers of the S8 smoke (tests/smoke/s8.mjs). The tests not yet written are placeholders.

const STAGES = ["design-domain", "design-build", "design-gallery"];
const stageRuns = (exploration) => STAGES.map((stage) => ({ exploration, stage }));

test("s8-one-pipeline-per-exploration-accepted", () => {
  const explorations = ["calm", "bold"];
  const runs = [...stageRuns("calm"), ...stageRuns("bold")];

  assert.equal(typeof s8.assertOnePipelinePerExploration, "function", "tests/smoke/s8.mjs exports assertOnePipelinePerExploration");

  const result = s8.assertOnePipelinePerExploration({ explorations, runs });

  assert.deepEqual(result, { count: 2, explorations: ["calm", "bold"] }, "each exploration ran design-domain, design-build and design-gallery once, so the check passes and reports both");
});

test("s8-rejects-missing-or-repeated-stage", () => {
  assert.fail("not implemented: s8-rejects-missing-or-repeated-stage");
});

test("s8-rejects-shared-pipeline", () => {
  assert.fail("not implemented: s8-rejects-shared-pipeline");
});

test("s8-iterate-asks-in-auto", () => {
  assert.fail("not implemented: s8-iterate-asks-in-auto");
});

test("s8-rejects-iterate-auto-passed", () => {
  assert.fail("not implemented: s8-rejects-iterate-auto-passed");
});

test("s8-no-publish-stage-accepted", () => {
  assert.fail("not implemented: s8-no-publish-stage-accepted");
});

test("s8-rejects-publish-stage", () => {
  assert.fail("not implemented: s8-rejects-publish-stage");
});

test("s8-spend-cap-clamped", () => {
  assert.fail("not implemented: s8-spend-cap-clamped");
});

test("s8-no-critique-refuter-seen", () => {
  assert.fail("not implemented: s8-no-critique-refuter-seen");
});
