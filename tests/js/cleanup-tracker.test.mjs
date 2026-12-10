import { test } from "node:test";
import assert from "node:assert/strict";

// Scenario tracker-convention: closing a ticket or moving it to done follows a convention pb identifies or asks about once,
// like branch_convention. pb has no tracker knowledge of its own.

// A recorded tracker convention is surfaced in the clean-up result for the session to carry out; pb runs no tracker command
// of its own.
test("tracker-convention-recorded-is-followed", () => {
  assert.fail("not implemented: tracker-convention-recorded-is-followed");
});

// With no recorded tracker convention, the clean-up result says to identify or ask once, and records the answer so later
// runs do not ask again.
test("tracker-convention-missing-asks-once", () => {
  assert.fail("not implemented: tracker-convention-missing-asks-once");
});
