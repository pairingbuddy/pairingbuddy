// Task 114: the S9 smoke no longer has the three design flaws the critique found.
import { test } from "node:test";
import assert from "node:assert/strict";

test("s9-task-2-independent-or-stacked", () => {
  assert.fail("not implemented: the S9 sample plan's Task 2 does not depend on Task 1's code, or the dependency is declared so the unit stacks and the classifier is not unsure");
});

test("s9-unit-count-from-plan-tasks", () => {
  assert.fail("not implemented: the smoke takes its expected unit count from the plan's tasks, not from PR lines written after the run");
});

test("s9-partial-publish-fails-check", () => {
  assert.fail("not implemented: with two planned units and one published draft PR, the one-draft-per-unit and remote-branch checks fail");
});

test("s9-forced-stop-does-not-need-survivor", () => {
  assert.fail("not implemented: the forced stop makes a test run fail by a rule that does not wait on a safety-net fix return, so it fires on the TDD or full-suite run");
});

test("s9-forced-stop-says-session-stopped", () => {
  assert.fail("not implemented: after the forced stop the exit summary says 'Session stopped' and no unit branch is pushed");
});
