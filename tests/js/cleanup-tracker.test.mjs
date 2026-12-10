import { test } from "node:test";
import assert from "node:assert/strict";
import * as publish from "../../shared-node/publish.mjs";

// Scenario tracker-convention: closing a ticket or moving it to done follows a convention pb identifies or asks about once,
// like branch_convention. pb has no tracker knowledge of its own.

// A recorded tracker convention is surfaced in the clean-up result for the session to carry out; pb runs no tracker command
// of its own.
test("tracker-convention-recorded-is-followed", () => {
  const convention = { description: "Move the ticket to Done", examples: ["PROJ-1 -> Done"] };
  const gitConfig = { cleanup: { local: true, tracker_convention: convention } };

  const result = publish.trackerCleanup(gitConfig);

  assert.deepEqual(result.convention, convention, "the recorded convention is surfaced for the session to carry out");
  assert.equal(result.action, "follow", "a recorded convention is followed, not asked about again");
  assert.equal(result.command, undefined, "pb runs no tracker command of its own");
});

// With no recorded tracker convention, the clean-up result says to identify or ask once, and records the answer so later
// runs do not ask again.
test("tracker-convention-missing-asks-once", () => {
  assert.fail("placeholder: not implemented");
});
