// Tests for PAIRINGBUDDY_PLAN_PATH export in solo-buddy.sh.
import { test } from "node:test";
import assert from "node:assert/strict";

import { scriptContent } from "./solo-script.mjs";
import { splitLines } from "../helpers/sandbox.mjs";

test("plan path export present", () => {
  assert.match(
    scriptContent(),
    /export\s+PAIRINGBUDDY_PLAN_PATH/,
    "solo-buddy.sh must contain 'export PAIRINGBUDDY_PLAN_PATH'",
  );
});

test("plan path export value matches plan file", () => {
  assert.match(
    scriptContent(),
    /export\s+PAIRINGBUDDY_PLAN_PATH=["']?\$PLAN_FILE["']?/,
    "export PAIRINGBUDDY_PLAN_PATH must be assigned the value of $PLAN_FILE",
  );
});

test("plan path export near other exports", () => {
  const lines = splitLines(scriptContent());
  const planPathLine = lines.findIndex((line) => /export\s+PAIRINGBUDDY_PLAN_PATH/.test(line));

  assert.notEqual(planPathLine, -1, "solo-buddy.sh must contain 'export PAIRINGBUDDY_PLAN_PATH'");

  const window = lines.slice(Math.max(0, planPathLine - 5), planPathLine + 6);
  const nearbyExports = window.filter(
    (line) => /export\s+PAIRINGBUDDY_/.test(line) && !/export\s+PAIRINGBUDDY_PLAN_PATH/.test(line),
  );
  assert.ok(nearbyExports.length > 0, "export PAIRINGBUDDY_PLAN_PATH must appear near other PAIRINGBUDDY_ exports");
});
