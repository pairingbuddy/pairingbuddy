// Tests for PostToolUse hook file extraction functionality.
//
// Tests verify the hook extracts the current file path from state files and includes
// it in solo-status and solo-progress.log for tracking which file is being worked on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { runHook } from "../helpers/run-hook.mjs";
import { nonEmptyLines, pbFile, planEnv, soloDir, tempDir } from "../helpers/sandbox.mjs";

const SOLO = { PAIRINGBUDDY_SOLO: "true" };

const taskStdin = (agentName = "test-agent") => ({ tool_name: "Agent", tool_input: { subagent_type: agentName } });

// A pairingbuddy state file with the given content.
const writeState = (dir, name, content) => writeFileSync(pbFile(dir, name), JSON.stringify(content));

function readLogLines(dir) {
  const logFile = pbFile(dir, "solo-progress.log");
  assert.ok(existsSync(logFile), "Expected .pairingbuddy/solo-progress.log to be created");
  return nonEmptyLines(readFileSync(logFile, "utf8"));
}

function readStatusLines(dir) {
  const statusFile = pbFile(dir, "solo-status");
  assert.ok(existsSync(statusFile), "Expected .pairingbuddy/solo-status to be created");
  return nonEmptyLines(readFileSync(statusFile, "utf8"));
}

// Scenario: find-current-file-from-state | Test Case: current-batch-json-returns-first-test-file
test("current batch json returns first test file", (t) => {
  const dir = soloDir(t);
  writeState(dir, "current-batch.json", {
    batch: [
      { test_file: "tests/test_example.py", test_function: "test_one" },
      { test_file: "tests/test_other.py", test_function: "test_two" },
    ],
  });

  runHook(planEnv(dir, 3, 4), taskStdin(), dir);

  const logLines = readLogLines(dir);
  assert.ok(logLines.some((line) => line.includes("tests/test_example.py")), `Expected 'tests/test_example.py' in log, got: ${logLines}`);
});

// Scenario: find-current-file-from-state | Test Case: tests-json-fallback-returns-first-test-file
test("tests json fallback returns first test file", (t) => {
  const dir = soloDir(t);
  writeState(dir, "tests.json", {
    tests: [
      { test_id: "t1", test_file: "tests/test_fallback.py", test_function: "test_fallback" },
      { test_id: "t2", test_file: "tests/test_other.py", test_function: "test_other" },
    ],
  });

  runHook(planEnv(dir, 3, 4), taskStdin(), dir);

  const logLines = readLogLines(dir);
  assert.ok(logLines.some((line) => line.includes("tests/test_fallback.py")), `Expected 'tests/test_fallback.py' in log, got: ${logLines}`);
});

// Scenario: find-current-file-from-state | Test Case: current-batch-takes-priority-over-tests-json
test("current batch takes priority over tests json", (t) => {
  const dir = soloDir(t);
  writeState(dir, "current-batch.json", {
    batch: [{ test_file: "tests/test_priority.py", test_function: "test_priority" }],
  });
  writeState(dir, "tests.json", {
    tests: [{ test_id: "t1", test_file: "tests/test_secondary.py", test_function: "test_secondary" }],
  });

  runHook(planEnv(dir, 3, 4), taskStdin(), dir);

  const logLines = readLogLines(dir);
  assert.ok(logLines.some((line) => line.includes("tests/test_priority.py")), `Expected 'tests/test_priority.py' from current-batch, got: ${logLines}`);
  assert.ok(!logLines.some((line) => line.includes("tests/test_secondary.py")), `Should not use tests.json when current-batch exists, got: ${logLines}`);
});

// Scenario: find-current-file-from-state | Test Case: returns-null-when-no-state-files-present
test("returns null when no state files present", (t) => {
  const dir = soloDir(t);

  runHook(SOLO, taskStdin(), dir);

  const logLines = readLogLines(dir);
  assert.ok(logLines.length >= 1, "Expected at least one log line");
  assert.ok(!logLines.some((line) => line.includes("File:")), `Expected no 'File:' in log when state files absent, got: ${logLines}`);
});

// Scenario: find-current-file-from-state | Test Case: returns-null-when-state-files-have-no-file-path
test("returns null when state files have no file path", (t) => {
  const dir = soloDir(t);
  writeState(dir, "current-batch.json", { batch: [] });

  runHook(SOLO, taskStdin(), dir);

  const logLines = readLogLines(dir);
  assert.ok(logLines.length >= 1, "Expected at least one log line");
  assert.ok(!logLines.some((line) => line.includes("File:")), `Expected no 'File:' in log when batch is empty, got: ${logLines}`);
});

// Scenario: solo-status-format. The new status format has no 'File:' line (removed in format rework); the file path
// is still tracked in the progress log.
test("status no file line in new format", (t) => {
  const dir = soloDir(t);
  writeState(dir, "current-batch.json", {
    batch: [{ test_file: "tests/test_status.py", test_function: "test_status" }],
  });

  runHook(planEnv(dir, 3, 4), taskStdin(), dir);

  const statusLines = readStatusLines(dir);
  assert.ok(!statusLines.some((line) => line.includes("File:")), `Expected no 'File:' line in solo-status (removed in rework), got: ${statusLines}`);
});

// Scenario: solo-status-includes-file-line | Test Case: status-omits-file-line-when-no-file-path
test("status omits file line when no file path", (t) => {
  const dir = soloDir(t);

  runHook(planEnv(dir, 3, 4), taskStdin(), dir);

  const statusLines = readStatusLines(dir);
  assert.ok(!statusLines.some((line) => line.includes("File:")), `Expected no 'File:' line when no file available, got: ${statusLines}`);
});

// Scenario: solo-status-format. The Agent: line immediately follows the [N/M] progress bar line.
test("agent line follows progress bar", (t) => {
  const dir = soloDir(t);

  runHook(planEnv(dir, 3, 4), taskStdin("test-agent"), dir);

  const statusLines = readStatusLines(dir);
  const barIndex = statusLines.findIndex((line) => /^\[\d+\/\d+\]/.test(line.trim()));
  assert.notEqual(barIndex, -1, `Expected a '[N/M]' progress bar line, got: ${statusLines}`);
  assert.ok(barIndex + 1 < statusLines.length, `Expected a line after the progress bar, got: ${statusLines}`);
  assert.ok(statusLines[barIndex + 1].includes("Agent:"), `Expected 'Agent:' after progress bar, got: ${statusLines}`);
});

// Scenario: progress-log-includes-file-path | Test Case: log-line-includes-file-path-when-available
test("log line includes file path when available", (t) => {
  const dir = soloDir(t);
  writeState(dir, "current-batch.json", {
    batch: [{ test_file: "tests/test_log_file.py", test_function: "test_log" }],
  });

  runHook(planEnv(dir, 3, 4), taskStdin(), dir);

  const logLines = readLogLines(dir);
  assert.ok(logLines.some((line) => line.includes("tests/test_log_file.py")), `Expected 'tests/test_log_file.py' in log line, got: ${logLines}`);
});

// Scenario: progress-log-includes-file-path | Test Case: log-line-omits-file-path-when-unavailable
test("log line omits file path when unavailable", (t) => {
  const dir = soloDir(t);

  runHook(planEnv(dir, 3, 4), taskStdin(), dir);

  const logLines = readLogLines(dir);
  assert.ok(logLines.length >= 1, "Expected at least one log line");
  assert.ok(!/(tests\/|src\/)[^\s]*\.py/.test(logLines[0]), `Expected no file path in log when unavailable, got: ${logLines[0]}`);
});

// Scenario: no-errors-when-state-files-absent | Test Case: hook-exits-cleanly-when-pairingbuddy-dir-absent
test("hook exits cleanly when pairingbuddy dir absent", (t) => {
  const dir = tempDir(t);

  const result = runHook(SOLO, taskStdin(), dir);

  assert.equal(result.status, 0, `Expected clean exit, got status=${result.status}, stderr=${JSON.stringify(result.stderr)}`);
});

// Scenario: no-errors-when-state-files-absent | Test Case: hook-exits-cleanly-when-state-files-absent
test("hook exits cleanly when state files absent", (t) => {
  const dir = soloDir(t);

  const result = runHook(SOLO, taskStdin(), dir);

  assert.equal(result.status, 0, `Expected clean exit, got status=${result.status}, stderr=${JSON.stringify(result.stderr)}`);
});
