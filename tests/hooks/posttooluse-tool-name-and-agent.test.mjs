// Tests for PostToolUse hook tool_name filtering and agent name extraction.
//
// Tests verify the hook correctly:
// 1. Filters on tool_name "Agent" (not "Task")
// 2. Extracts agent name from tool_input.subagent_type (not tool_input.description)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { runHook } from "../helpers/run-hook.mjs";
import { nonEmptyLines, pbFile, planEnv, soloDir } from "../helpers/sandbox.mjs";

const SOLO = { PAIRINGBUDDY_SOLO: "true" };

const agentStdin = (agentName = "test-agent") => ({
  tool_name: "Agent",
  tool_input: { subagent_type: agentName, description: "some description" },
});

const nonAgentStdin = (toolName = "Read") => ({ tool_name: toolName, tool_input: { path: "some/file.py" } });

// solo-progress.log must exist; returns its non-empty lines.
function readLogLines(dir) {
  const logFile = pbFile(dir, "solo-progress.log");
  assert.ok(existsSync(logFile), "Expected .pairingbuddy/solo-progress.log to be created");
  return nonEmptyLines(readFileSync(logFile, "utf8"));
}

// Scenario: tool-name-filter | Test Case: processes-agent-tool-events
test("processes agent tool events", (t) => {
  const dir = soloDir(t);

  runHook(planEnv(dir, 3, 4), agentStdin("test-agent"), dir);

  assert.ok(readLogLines(dir).length >= 1, "Expected hook to write log when tool_name is Agent");
});

// Scenario: tool-name-filter | Test Case: skips-non-agent-tool-events
for (const toolName of ["Read", "Write", "Task"]) {
  test(`skips non agent tool events ${toolName.toLowerCase()}`, (t) => {
    const dir = soloDir(t);

    runHook(SOLO, nonAgentStdin(toolName), dir);

    assert.ok(!existsSync(pbFile(dir, "solo-progress.log")), "Expected hook to skip non-Agent tool_name");
  });
}

// Scenario: agent-name-extraction | Test Case: agent-name-from-subagent-type
test("agent name from subagent type", (t) => {
  const dir = soloDir(t);
  const agentName = "my-special-agent";
  const description = "this should appear in log";

  runHook(planEnv(dir, 3, 4), { tool_name: "Agent", tool_input: { subagent_type: agentName, description } }, dir);

  const logContent = readLogLines(dir).join("\n");
  assert.ok(logContent.includes(agentName), `Expected agent name '${agentName}' (from subagent_type) in log`);
  assert.ok(logContent.includes(description), `Expected description '${description}' from tool_input in log`);
});

// Scenario: agent-name-extraction | Test Case: agent-name-unknown-when-subagent-type-absent
test("agent name unknown when subagent type absent", (t) => {
  const dir = soloDir(t);

  runHook(
    planEnv(dir, 3, 4),
    { tool_name: "Agent", tool_input: { description: "some description without subagent_type" } },
    dir,
  );

  const logContent = readLogLines(dir).join("\n");
  assert.ok(logContent.includes("unknown"), `Expected fallback to 'unknown' when subagent_type missing, got: ${logContent}`);
});
