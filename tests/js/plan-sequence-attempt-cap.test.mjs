// Scenario: plan-sequence-attempt-cap-set-aside. Past the attempt cap the auto route sets the work aside with a note and never stops the run.
import { test } from "node:test";
import assert from "node:assert/strict";

test("cap-reached-sets-findings-aside-with-note", () => {
  assert.fail("not implemented: when every fix is rejected up to the cap of 5, the stage returns with the findings left as is, a capped reason naming the cap, and a rollback note per attempt");
});

test("cap-reached-never-stops-run", () => {
  assert.fail("not implemented: after the cap the stage still runs stage finish, calls no stage stop, and its return carries no stop");
});

test("cap-counts-parse-breaks", () => {
  assert.fail("not implemented: fixes that break the parse count toward the attempt cap, so a fixer that keeps breaking the parse ends at 5 attempts and the run goes on");
});

test("cap-reached-plan-restored-to-last-kept", () => {
  assert.fail("not implemented: at the cap the plan file holds the bytes of the last kept state, not a half-fixed one");
});
