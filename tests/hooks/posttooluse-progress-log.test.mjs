// Tests for PostToolUse hook progress log functionality.
//
// Tests verify the hook creates and maintains solo-progress.log with proper formatting
// for tracking task execution progress in Solo mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { runHook } from "../helpers/run-hook.mjs";
import { nonEmptyLines, pbFile, planEnv, soloDir } from "../helpers/sandbox.mjs";

const SOLO = { PAIRINGBUDDY_SOLO: "true" };
const quoted = (value) => JSON.stringify(value);

function taskStdin(agentName = "test-agent", description = undefined) {
  const toolInput = { subagent_type: agentName };
  if (description !== undefined) toolInput.description = description;
  return { tool_name: "Agent", tool_input: toolInput };
}

// solo-progress.log must exist; returns its non-empty lines.
function readLogLines(dir) {
  const logFile = pbFile(dir, "solo-progress.log");
  assert.ok(existsSync(logFile), "Expected .pairingbuddy/solo-progress.log to be created");
  return nonEmptyLines(readFileSync(logFile, "utf8"));
}

// Scenario: log-file-creation | Test Case: log-file-created-when-absent
test("log file created when absent", (t) => {
  const dir = soloDir(t);

  runHook(SOLO, taskStdin(), dir);

  assert.ok(existsSync(pbFile(dir, "solo-progress.log")), "Expected the hook to create solo-progress.log");
});

// Scenario: log-line-format-with-progress | Test Case: log-line-has-iso8601-timestamp
test("log line has iso8601 timestamp", (t) => {
  const dir = soloDir(t);

  runHook(planEnv(dir, 3, 4), taskStdin(), dir);

  const firstLine = readLogLines(dir)[0];
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(firstLine), `Expected log line to start with ISO 8601 timestamp, got: ${quoted(firstLine)}`);
});

// Scenario: log-line-format-with-progress | Test Case: log-line-has-nm-bracket-notation
test("log line has nm bracket notation", (t) => {
  const dir = soloDir(t);

  runHook(planEnv(dir, 3, 4), taskStdin(), dir);

  const logContent = readLogLines(dir).join("\n");
  assert.ok(logContent.includes("[3/7]"), `Expected '[3/7]' in solo-progress.log for 3 completed out of 7, got: ${quoted(logContent)}`);
});

// Scenario: log-line-format-with-progress | Test Case: log-line-has-agent-name
test("log line has agent name", (t) => {
  const dir = soloDir(t);
  const agentName = "my-special-agent";

  runHook(SOLO, taskStdin(agentName), dir);

  const logContent = readLogLines(dir).join("\n");
  assert.ok(logContent.includes(agentName), `Expected agent name '${agentName}' in solo-progress.log, got: ${quoted(logContent)}`);
});

// Scenario: log-line-format-with-progress | Test Case: log-line-has-task-description
test("log line has task description", (t) => {
  const dir = soloDir(t);
  const taskDescription = "running the integration tests";

  runHook(SOLO, taskStdin("test-agent", taskDescription), dir);

  const logContent = readLogLines(dir).join("\n");
  assert.ok(logContent.includes(taskDescription), `Expected task description '${taskDescription}' in solo-progress.log, got: ${quoted(logContent)}`);
});

// Scenario: log-line-format-unknown-progress | Test: unknown-question-mark
test("log line unknown uses question mark notation", (t) => {
  const dir = soloDir(t);

  runHook(SOLO, taskStdin(), dir);

  const logContent = readLogLines(dir).join("\n");
  assert.ok(logContent.includes("[?/?]"), `Expected '[?/?]' in solo-progress.log when no plan available, got: ${quoted(logContent)}`);
});

// Scenario: log-line-format-unknown-progress | Test: unknown-timestamp-agent
test("log line unknown still has timestamp and agent", (t) => {
  const dir = soloDir(t);
  const agentName = "some-agent";

  runHook(SOLO, taskStdin(agentName), dir);

  const firstLine = readLogLines(dir)[0];
  assert.ok(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(firstLine), `Expected ISO 8601 timestamp in log line, got: ${quoted(firstLine)}`);
  assert.ok(firstLine.includes(agentName), `Expected agent name '${agentName}' in log line, got: ${quoted(firstLine)}`);
});

// Scenario: append-only-behavior | Test Case: second-invocation-appends-new-line
test("second invocation appends new line", (t) => {
  const dir = soloDir(t);

  runHook(SOLO, taskStdin("agent-one"), dir);
  runHook(SOLO, taskStdin("agent-two"), dir);

  const lines = readLogLines(dir);
  assert.equal(lines.length, 2, `Expected exactly 2 lines after two invocations, got ${lines.length}: ${quoted(lines)}`);
  assert.ok(lines[0].includes("agent-one"), `Expected first entry to contain 'agent-one', got: ${quoted(lines[0])}`);
  assert.ok(lines[1].includes("agent-two"), `Expected second entry to contain 'agent-two', got: ${quoted(lines[1])}`);
});

// Scenario: solo-mode-guard | Test Case: no-log-when-not-solo-mode
test("no log when not solo mode", (t) => {
  const dir = soloDir(t);

  // runHook leaves PAIRINGBUDDY_SOLO out by default; an empty env keeps it unset.
  runHook({}, taskStdin(), dir);

  assert.ok(!existsSync(pbFile(dir, "solo-progress.log")), "Expected solo-progress.log NOT to be created when PAIRINGBUDDY_SOLO is unset");
});

// Scenario: solo-mode-guard | Test Case: no-log-for-non-task-tool
test("no log for non task tool", (t) => {
  const dir = soloDir(t);

  runHook(SOLO, { tool_name: "Read", tool_input: { path: "some/file.py" } }, dir);

  assert.ok(!existsSync(pbFile(dir, "solo-progress.log")), "Expected solo-progress.log NOT to be created for non-Task tool (Read)");
});
