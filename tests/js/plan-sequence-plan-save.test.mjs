// Scenario: plan-sequence-plan-md-saved-before-fix. The CLI saves the plan MD before each fix attempt so a bad fix can be undone.
import { test } from "node:test";
import assert from "node:assert/strict";

test("plan-sequence-saves-plan-before-each-fix", () => {
  assert.fail("not implemented: for each fix attempt, the first and any retry, the stage has the CLI save the plan MD through the runner before the sequence-tasks fix call is spawned");
});

test("plan-save-copies-plan-md-byte-for-byte", () => {
  assert.fail("not implemented: the CLI save verb stores a copy at the config output_path whose bytes equal the original, including trailing whitespace, CRLF line endings and non-ASCII text");
});

test("plan-save-refuses-missing-plan", () => {
  assert.fail("not implemented: the CLI save verb refuses with a clear message and writes no copy when the plan file at output_path does not exist");
});
