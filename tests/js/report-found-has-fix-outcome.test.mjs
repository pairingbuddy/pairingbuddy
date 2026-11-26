// Task 114: each surviving finding in a stage report carries its outcome from fix rounds, course-checker verdicts and rollbacks.
import { test } from "node:test";
import assert from "node:assert/strict";

test("survivor-fixed-outcome", () => {
  assert.fail("not implemented: a survivor whose fix round succeeded is reported with outcome fixed");
});

test("survivor-rolled-back-outcome", () => {
  assert.fail("not implemented: a survivor whose fix was rolled back is reported as not fixed, with the rollback named");
});

test("survivor-untouched-outcome", () => {
  assert.fail("not implemented: a survivor with no fix attempt is reported as left as is");
});

test("course-checker-better-verdict-used", () => {
  assert.fail("not implemented: a course-checker verdict of 'better' for a finding is carried into that finding's outcome in the intake report");
});
