// Scenario: G:plan-done is the final human round at the end of planning. It asks even in auto mode, parks the plan run,
// and is skipped only on the human's explicit "go plan and then execute" answer. Pure gate decision and stage graph rules.
import { test } from "node:test";
import assert from "node:assert/strict";

test("plan-done-asks-in-auto-mode", () => {
  assert.fail("not implemented: in auto mode the G:plan-done decision is ask the human, not auto-approve");
});

test("plan-done-parks-run", () => {
  assert.fail("not implemented: in auto mode G:plan-done parks the plan run (state parked, waiting on the human) and lets other independent work go on");
});

test("plan-done-skipped-on-explicit-go", () => {
  assert.fail("not implemented: G:plan-done is skipped only when a recorded human-only answer 'go plan and then execute' exists");
});

test("plan-done-not-skipped-when-inferred", () => {
  assert.fail("not implemented: with no recorded explicit answer, or with an inferred answer or one that comes from auto mode, G:plan-done is not skipped");
});

test("plan-done-last-planning-gate", () => {
  assert.fail("not implemented: G:plan-done is the last gate of the planning stage graph, after the plan check and sequence-tasks, with only the plan stop after it");
});

test("plan-done-stop-code-in-auto-route", () => {
  assert.fail("not implemented: every stop code the plan-done gate or the re-plan stage writes has a row in the auto-route table");
});
