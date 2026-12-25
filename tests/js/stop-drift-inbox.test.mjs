import { test } from "node:test";
import assert from "node:assert/strict";

// Rework of T15: on a drifted pb build the Stop hook ends the turn before it takes the control inbox,
// so a routed task or answer stays in the inbox for the restarted session.

test("drifted build with a routed task and a routed answer leaves both in the inbox and does not block", () => {
  assert.fail("not implemented: drifted build keeps a routed task and a routed answer in the inbox");
});

test("drifted build with no run root leaves a routed task in the inbox and does not block", () => {
  assert.fail("not implemented: drifted build with no run root keeps a routed task in the inbox");
});

test("drifted build after the restart is told leaves a later routed task in the inbox and does not block", () => {
  assert.fail("not implemented: later stops on a drifted build keep a routed task in the inbox");
});
