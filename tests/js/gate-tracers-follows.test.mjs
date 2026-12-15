// Scenario: gate-tracers-follows. G:tracers is the gate that follows the plan-tracers stage.
import { test } from "node:test";

test("after plan-tracers ends the next action is the G:tracers gate and plan-sequence does not start before it passes", () => {
  throw new Error("not implemented: gate tracers after stage");
});

test("G:tracers is not offered while plan-tracers has not ended", () => {
  throw new Error("not implemented: gate tracers not before stage");
});
