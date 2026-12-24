// A test run inside a Claude Code session must not inherit the session variables that change what pb does: the shared
// JS test setup and the JS pool's node environment both clear them.
import { test } from "node:test";
import assert from "node:assert/strict";

test("the shared JS test setup and the JS pool's node environment both drop CLAUDE_PLUGIN_ROOT, CLAUDE_CODE_ENTRYPOINT, PAIRINGBUDDY_GATE_POLICY and PAIRINGBUDDY_SOLO", () => {
  assert.fail("not implemented: session variables are cleared by the shared setup and by the JS pool's node environment");
});
