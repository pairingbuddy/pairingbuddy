// The route for conflict markers a run cannot resolve itself (shared-node/auto-route.mjs conflictRoute): always the task
// that resolves them, never the human, until the tasks that tried stalled (shared-node/limits.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PARK, STALL_AFTER, conflictRoute } from "../../shared-node/auto-route.mjs";

test("a unit with a plan gets its resolving task from pb plan next, in a publish run or not", () => {
  assert.deepEqual(conflictRoute({ inPublishRun: true, hasPlan: true, tried: 0 }), { do: "plan-next" });
  assert.deepEqual(conflictRoute({ inPublishRun: false, hasPlan: true, tried: 0 }), { do: "plan-next" });
});

test("a publish run with no plan is ended by pb unit status, which hands out the task", () => {
  assert.deepEqual(conflictRoute({ inPublishRun: true, hasPlan: false, tried: 1 }), { do: "unit-status" });
});

test("with no run open and no plan, the session opens a code run for the task", () => {
  assert.deepEqual(conflictRoute({ inPublishRun: false, hasPlan: false, tried: 0 }), { do: "code-run" });
});

test("past the tries, the unit is set aside", () => {
  assert.deepEqual(conflictRoute({ inPublishRun: true, hasPlan: false, tried: STALL_AFTER }), { do: PARK });
});
