// Task 114: a stage report says what was refuted and why, and says so when nothing was attacked.
import { test } from "node:test";
import assert from "node:assert/strict";

test("refuted-entry-carries-reason", () => {
  assert.fail("not implemented: a refuted finding in the report includes the refuter's reason");
});

test("refuter-schema-requires-reason", () => {
  assert.fail("not implemented: the refuter return schema has a reason field, and the contract tests for schemas and inline agent schemas agree");
});

test("no-refuter-stage-says-not-refuted", () => {
  assert.fail("not implemented: a stage with survivors and no refuter wired gets a notCovered line saying its findings were not refuted");
});

test("survives-reasoning-not-in-ambiguities", () => {
  assert.fail("not implemented: a refuter's reasoning for 'survives' is not listed as a question for the human in the report's ambiguities");
});
