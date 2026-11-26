// Task 114: the R20 gaps in what ran and what was not covered are closed.
import { test } from "node:test";
import assert from "node:assert/strict";

test("tdd-report-has-green-evidence", () => {
  assert.fail("not implemented: the code-tdd report shows GREEN exit codes and an excerpt next to the RED evidence");
});

test("uncovered-lens-is-a-sentence", () => {
  assert.fail("not implemented: an uncovered lens appears as a sentence in notCovered, not as a bare lens name");
});

test("refuter-not-checked-names-finding", () => {
  assert.fail("not implemented: a refuter's not_checked line in the report names the finding it concerns");
});

test("no-suite-note-when-stage-never-runs-tests", () => {
  assert.fail("not implemented: a stage that never runs the full suite does not carry the 'full suite did not run' note, and a stage that does run it still can");
});
