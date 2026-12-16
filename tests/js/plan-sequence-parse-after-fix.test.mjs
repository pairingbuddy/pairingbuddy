// Scenario: plan-sequence-parse-after-fix. The parse re-runs after each fix; a fix that breaks it counts as broke-something with no model and is rolled back.
import { test } from "node:test";
import assert from "node:assert/strict";

test("parse-reruns-after-each-kept-fix", () => {
  assert.fail("not implemented: after a kept fix the runner is asked for plan check --config once more than before the fix, so the kept plan is parsed again");
});

test("fix-that-breaks-parse-is-broke-something-no-model", () => {
  assert.fail("not implemented: when the parse run after a fix reports ok false, the attempt is recorded as broke-something and no course-checker agent is spawned for it");
});

test("fix-that-breaks-parse-is-rolled-back", () => {
  assert.fail("not implemented: a fix whose parse fails is followed by a rollback --artifact call for that fix key and the plan MD is restored");
});

test("broke-parse-error-reaches-next-fix", () => {
  assert.fail("not implemented: the parse errors of a broken fix reach the retry fix's what_went_wrong notes");
});

test("parse-ok-fix-still-goes-to-checker", () => {
  assert.fail("not implemented: a fix whose parse passes goes on to the course checker, so a parsing but wrong fix is still judged");
});

test("parse-with-no-report-is-unjudged-not-passed", () => {
  assert.fail("not implemented: a parse run that prints no usable report after a fix does not pass the fix: it is set aside unjudged and the group is tried again");
});
