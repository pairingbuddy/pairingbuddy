// Scenario: plan-sequence-rollback-restores-plan. pb rollback --artifact restores the saved plan MD when a plan-sequence fix is rejected.
import { test } from "node:test";
import assert from "node:assert/strict";

test("rollback-artifact-restores-plan-md-byte-for-byte", () => {
  assert.fail("not implemented: after a fix rewrites the plan MD and pb rollback --artifact --from <fix key> runs, the plan file at output_path has exactly the bytes it had before that fix attempt");
});

test("rollback-restores-plan-after-bad-verdict-in-stage", () => {
  assert.fail("not implemented: a course-checker verdict of wrong-direction ends with a rollback --artifact call, the plan file is restored to its pre-fix bytes, and the retry fix starts from those bytes");
});

test("rollback-second-fix-restores-latest-kept-plan", () => {
  assert.fail("not implemented: when fix 1 is kept and fix 2 is rejected, the rollback restores the plan as fix 1 left it, not the original plan");
});

test("rollback-other-stage-artifact-leaves-no-plan-touched", () => {
  assert.fail("not implemented: a pr-draft or other non-plan artifact rollback only moves the artifact aside and reads or writes no plan file");
});

test("rollback-artifact-missing-saved-plan-refused", () => {
  assert.fail("not implemented: a plan-sequence rollback --artifact with no saved plan copy refuses and leaves the plan file and the artifact where they were");
});
