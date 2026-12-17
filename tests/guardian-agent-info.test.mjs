// Guardian hook agent info field tests.
//
// Tests for hooks/guardian.mjs - Agent info tracking (lastTool, lastAgent, lastDescription).
// These fields are written to the session state file for observability.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { runGuardian } from "./helpers/guardian.mjs";
import { tempDir } from "./helpers/sandbox.mjs";

const readState = (sessionFile) => JSON.parse(readFileSync(sessionFile, "utf8"));

describe("guardian agent info", () => {
  // With tool_name: "Bash" and no injection trigger (elapsedMs=1000 is before any interval), the session file
  // contains lastTool: "Bash".
  test("guardian writes lasttool on every call", (t) => {
    const { sessionFile } = runGuardian(tempDir(t), { sessionId: "test-lasttool", toolName: "Bash", elapsedMs: 1000 });

    assert.ok(existsSync(sessionFile), `Expected session file at ${sessionFile}`);
    assert.equal(readState(sessionFile).lastTool, "Bash");
  });

  // lastAgent comes from tool_input.subagent_type for Agent tools.
  test("guardian writes lastagent for agent tool", (t) => {
    const { sessionFile } = runGuardian(tempDir(t), {
      sessionId: "test-lastagent",
      toolName: "Agent",
      toolInput: { subagent_type: "pairingbuddy:implement-tests" },
      elapsedMs: 1000,
    });

    assert.ok(existsSync(sessionFile), `Expected session file at ${sessionFile}`);
    assert.equal(readState(sessionFile).lastAgent, "pairingbuddy:implement-tests");
  });

  // lastDescription comes from tool_input.description for Agent tools.
  test("guardian writes lastdescription for agent tool", (t) => {
    const { sessionFile } = runGuardian(tempDir(t), {
      sessionId: "test-lastdescription",
      toolName: "Agent",
      toolInput: { description: "Implement tests for reverse_string" },
      elapsedMs: 1000,
    });

    assert.ok(existsSync(sessionFile), `Expected session file at ${sessionFile}`);
    assert.equal(readState(sessionFile).lastDescription, "Implement tests for reverse_string");
  });

  // First call with Agent sets lastAgent, second call with Bash preserves it.
  test("guardian preserves lastagent for non agent tool", (t) => {
    const dir = tempDir(t);
    const toolInput = { subagent_type: "pairingbuddy:implement-tests", description: "Implement tests" };
    runGuardian(dir, { sessionId: "test-preserve-agent", toolName: "Agent", toolInput, elapsedMs: 300_000 });

    // The second call has no elapsedMs, so it reads the existing state.
    const { sessionFile } = runGuardian(dir, { sessionId: "test-preserve-agent", toolName: "Bash" });

    assert.equal(readState(sessionFile).lastAgent, "pairingbuddy:implement-tests");
  });

  // First call with Agent sets lastDescription, second call with Write preserves it.
  test("guardian preserves lastdescription for non agent tool", (t) => {
    const dir = tempDir(t);
    const toolInput = { subagent_type: "pairingbuddy:implement-tests", description: "Implement tests" };
    runGuardian(dir, { sessionId: "test-preserve-desc", toolName: "Agent", toolInput, elapsedMs: 300_000 });

    // The second call has no elapsedMs, so it reads the existing state.
    const { sessionFile } = runGuardian(dir, { sessionId: "test-preserve-desc", toolName: "Write" });

    assert.equal(readState(sessionFile).lastDescription, "Implement tests");
  });

  // With elapsedMs=1000 (no injection trigger), agent info fields are still present in the session file.
  test("guardian agent info written when no injection", (t) => {
    const { sessionFile } = runGuardian(tempDir(t), {
      sessionId: "test-no-injection",
      toolName: "Agent",
      toolInput: { subagent_type: "pairingbuddy:create-tests", description: "Create placeholder tests" },
      elapsedMs: 1000,
    });

    assert.ok(existsSync(sessionFile), `Expected session file at ${sessionFile}`);
    const state = readState(sessionFile);
    assert.equal(state.lastTool, "Agent", "Expected lastTool to be written");
    assert.equal(state.lastAgent, "pairingbuddy:create-tests", "Expected lastAgent to be written even without injection");
    assert.equal(state.lastDescription, "Create placeholder tests", "Expected lastDescription to be written even without injection");
  });
});
