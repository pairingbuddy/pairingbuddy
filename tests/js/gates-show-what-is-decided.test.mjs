// Task 114: each human gate shows what the person is deciding, in the band, pane and report.
import { test } from "node:test";
import assert from "node:assert/strict";

test("g-type-shows-question-text", () => {
  assert.fail("not implemented: at G:type with a needsHuman question, the band, pane and live report show the question text, not only 'your OK on the task type'");
});

test("g-type-long-question-bounded", () => {
  assert.fail("not implemented: a long needsHuman question is cut at a fixed limit with an ellipsis in the band and pane, and the full text is in the report page");
});

test("g-publish-shows-pr-title", () => {
  assert.fail("not implemented: at G:publish the PR row shows the draft PR title instead of a dash");
});

test("g-task-end-shows-built-and-left-as-is", () => {
  assert.fail("not implemented: at G:task-end the BUILT row is filled and the left-as-is findings are listed before sign-off");
});
