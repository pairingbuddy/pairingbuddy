import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as publish from "../../shared-node/publish.mjs";
import { cleanUpMergedUnit } from "./cleanup-cli-fixture.mjs";

const { trackerCleanup } = publish;

// Scenario tracker-convention: closing a ticket or moving it to done follows a convention pb identifies or asks about once,
// like branch_convention. pb has no tracker knowledge of its own.

// A recorded tracker convention is surfaced in the clean-up result for the session to carry out; pb runs no tracker command
// of its own.
test("tracker-convention-recorded-is-followed", () => {
  const convention = { description: "Move the ticket to Done in Jira", examples: ["PB-12 -> Done"] };
  const gitConfig = { cleanup: { tracker_convention: convention } };

  const result = trackerCleanup(gitConfig);

  assert.equal(result.action, "follow", "a recorded convention is followed, not asked about");
  assert.deepEqual(result.convention, convention, "the recorded convention is surfaced for the session to carry out");
});

// With no recorded tracker convention, the clean-up result says to identify or ask once, and records the answer so later
// runs do not ask again.
test("tracker-convention-missing-asks-once", () => {
  const convention = { description: "Close the GitHub issue", examples: ["#12 closed"] };
  const unrecorded = { cleanup: { local: true } };

  const first = trackerCleanup(unrecorded);
  const recorded = publish.recordTrackerConvention(unrecorded, convention);
  const later = trackerCleanup(recorded);

  assert.equal(first.action, "ask", "with no recorded convention the session identifies or asks once");
  assert.deepEqual(recorded.cleanup.tracker_convention, convention, "the answer is written to cleanup.tracker_convention");
  assert.equal(recorded.cleanup.local, true, "other cleanup keys are kept when the answer is recorded");
  assert.equal(later.action, "follow", "later runs follow the recorded convention without asking again");
  assert.deepEqual(later.convention, convention, "the recorded convention is the one surfaced");
  assert.equal(unrecorded.cleanup.tracker_convention, undefined, "the config passed in is not changed");
});

// Through the CLI: pb unit cleanup surfaces the recorded convention, or says to ask, in its own result.

test("cli-cleanup-surfaces-recorded-tracker-convention", () => {
  const convention = { description: "Move the ticket to Done in Jira", examples: ["PB-12 -> Done"] };

  const { result, out } = cleanUpMergedUnit({ cleanup: { tracker_convention: convention } });

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(out.result, "cleaned", `the unit is cleaned, stdout ${result.stdout}`);
  assert.equal(out.tracker.action, "follow", "a recorded convention is followed, not asked about");
  assert.deepEqual(out.tracker.convention, convention, "the recorded convention is in the clean-up result for the session");
});

test("cli-cleanup-without-tracker-convention-says-ask", () => {
  const { result, out } = cleanUpMergedUnit();

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(out.tracker.action, "ask", "with no recorded convention the result tells the session to identify it or ask once");
});
