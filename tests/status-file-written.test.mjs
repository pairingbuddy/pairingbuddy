import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runHook } from "./helpers/run-hook.mjs";

// The status file the hook writes for an Agent tool call in solo mode, run once for the three tests.
let dir;
let statusFile;

before(() => {
  dir = mkdtempSync(join(tmpdir(), "status-file-"));
  mkdirSync(join(dir, ".pairingbuddy"));
  const stdinPayload = {
    tool_name: "Agent",
    tool_input: { subagent_type: "implement-tests", description: "implementing the test suite" },
  };
  runHook({ PAIRINGBUDDY_SOLO: "true" }, stdinPayload, dir);
  statusFile = join(dir, ".pairingbuddy", "solo-status");
});

after(() => rmSync(dir, { recursive: true, force: true }));

// Status file is written to .pairingbuddy/solo-status relative to cwd.
test("status file created in pairingbuddy dir", () => {
  assert.ok(existsSync(statusFile), "Expected .pairingbuddy/solo-status file to exist");
});

// Written status file contains agent name and indented description.
test("status file contains agent name", () => {
  const content = readFileSync(statusFile, "utf8");

  assert.ok(content.includes("Agent: implement-tests"));
  assert.ok(content.includes("  implementing the test suite"));
});

// Written status file contains the placeholder '[?/?]' when no plan is available.
test("status file contains progress line", () => {
  const content = readFileSync(statusFile, "utf8");

  assert.ok(content.includes("[?/?]"));
});
