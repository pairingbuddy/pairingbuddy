// Scenario: smoke S7 asserts stage and gate order on a tiny plan, and that re-plan leaves checked tasks identical,
// within the $6 cap. Only the assertion code and the runner registration are tested here; the live run is a final check.
import { test } from "node:test";
import assert from "node:assert/strict";

test("s7-order-check-passes-expected-order", () => {
  assert.fail("not implemented: the S7 order assertion accepts a ledger whose stages and gates run in planning order, ending with G:plan-done");
});

test("s7-order-check-fails-out-of-order", () => {
  assert.fail("not implemented: the S7 order assertion fails a ledger where a stage or gate is missing or out of order, and names the offender");
});

test("s7-checked-bytes-assertion", () => {
  assert.fail("not implemented: the S7 assertion fails when a checked task's bytes differ before and after the re-plan, and passes when they match");
});

test("s7-budget-cap-six-dollars", () => {
  assert.fail("not implemented: S7 is registered in the smoke runner with a --max-budget-usd of 6, and a run that reports more than $6 fails");
});
