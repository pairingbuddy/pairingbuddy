// Scenario: smoke S7 asserts stage and gate order on a tiny plan, and that re-plan leaves checked tasks identical,
// within the $6 cap. Only the assertion code and the runner registration are tested here; the live run is a final check.
import { test } from "node:test";
import assert from "node:assert/strict";

const STAGE_NAMES = ["plan-architecture", "decompose-tracer-bullets", "sequence-tasks", "plan-check", "plan-done"];
const doneStage = (name, attempt = 1) => ({ name, status: "done", attempt });
const loadS7 = () => import("../smoke/s7.mjs").catch(() => null);

test("s7-order-check-passes-expected-order", async () => {
  const s7 = await loadS7();
  assert.ok(s7, "tests/smoke/s7.mjs exists and exports assertOrder");
  const ledger = { kind: "plan", stages: STAGE_NAMES.map((name) => doneStage(name)), gates: ["G:plan-done"] };

  const check = () => s7.assertOrder(ledger);

  assert.doesNotThrow(check, "a ledger whose stages run in planning order and whose last gate is G:plan-done passes");
  assert.deepEqual(check(), { stages: STAGE_NAMES, lastGate: "G:plan-done" }, "the result names the stages in order and the last gate");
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
