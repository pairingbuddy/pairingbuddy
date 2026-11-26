// Task 114: a stage skipped because its answer was preset is named as skipped in the band, the pane STEPS and the report,
// never as next or not reached.
import { test } from "node:test";
import assert from "node:assert/strict";

test("between-steps-skips-preset-intake", () => {
  assert.fail("not implemented: with the task type preset and intake skipped, the between-steps band text names the next real step, not 'work out the task type'");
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
