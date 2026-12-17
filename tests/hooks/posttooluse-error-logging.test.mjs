// Tests for PostToolUse hook error logging functionality.
//
// Tests verify the hook gracefully handles invalid input and logs errors to
// solo-progress-errors.log with proper formatting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { runHook, runHookRaw } from "../helpers/run-hook.mjs";
import { nonEmptyLines, pbFile, soloDir, tempDir } from "../helpers/sandbox.mjs";

const SOLO = { PAIRINGBUDDY_SOLO: "true" };
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z/;

// The non-empty lines of solo-progress-errors.log, none when it does not exist.
function readErrorLogLines(dir) {
  const errorFile = pbFile(dir, "solo-progress-errors.log");
  return existsSync(errorFile) ? nonEmptyLines(readFileSync(errorFile, "utf8")) : [];
}

// Every file named name under dir, at any depth.
function findFiles(dir, name) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === name)
    .map((entry) => join(entry.parentPath, entry.name));
}

// Scenario: error-log-on-stdin-failure | Test Case: error-written-to-error-log
test("error written to error log", (t) => {
  const dir = soloDir(t);

  runHookRaw(SOLO, "this is not valid json{{{", dir);

  assert.ok(readErrorLogLines(dir).length >= 1, "Expected at least one entry in solo-progress-errors.log");
});

// Scenario: error-log-on-stdin-failure | Test Case: error-log-entry-has-timestamp
test("error log entry has timestamp", (t) => {
  const dir = soloDir(t);

  runHookRaw(SOLO, "not json at all", dir);

  const lines = readErrorLogLines(dir);
  assert.ok(lines.length >= 1, "Expected at least one entry in solo-progress-errors.log");
  assert.ok(TIMESTAMP.test(lines[0]), `Expected line to start with ISO-8601 timestamp, got: ${JSON.stringify(lines[0])}`);
});

// Scenario: error-log-on-stdin-failure | Test Case: error-log-entry-has-error-message
test("error log entry has error message", (t) => {
  const dir = soloDir(t);

  runHookRaw(SOLO, "totally invalid {json", dir);

  const lines = readErrorLogLines(dir);
  assert.ok(lines.length >= 1, "Expected at least one entry in solo-progress-errors.log");
  const afterTimestamp = lines[0].replace(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z\s*/, "");
  assert.ok(afterTimestamp.length > 0, "Expected error message content after timestamp");
});

// Scenario: exit-code-zero-on-failure | Test Case: exits-zero-on-invalid-json
test("exits zero on invalid json", (t) => {
  const dir = soloDir(t);

  const result = runHookRaw(SOLO, "not valid json at all }{", dir);

  assert.equal(result.status, 0, `Expected exit code 0, got ${result.status}. stderr: ${JSON.stringify(result.stderr)}`);
});

// Scenario: append-only-error-log | Test Case: multiple-errors-append-multiple-entries
test("multiple errors append multiple entries", (t) => {
  const dir = soloDir(t);

  runHookRaw(SOLO, "bad json first run", dir);
  runHookRaw(SOLO, "bad json second run", dir);

  const lines = readErrorLogLines(dir);
  assert.equal(lines.length, 2, `Expected exactly 2 error entries (append mode), got ${lines.length}: ${lines}`);
});

// Scenario: missing-pairingbuddy-dir | Test Case: exits-zero-when-pairingbuddy-dir-absent
test("exits zero when pairingbuddy dir absent", (t) => {
  const dir = tempDir(t);

  const result = runHookRaw(SOLO, "invalid json here", dir);

  assert.equal(
    result.status,
    0,
    `Expected exit code 0 when .pairingbuddy/ is absent, got ${result.status}. stderr: ${JSON.stringify(result.stderr)}`,
  );
});

// Scenario: missing-pairingbuddy-dir | Test Case: no-error-log-outside-pairingbuddy-dir
test("no error log outside pairingbuddy dir", (t) => {
  const dir = tempDir(t);

  runHookRaw(SOLO, "invalid json here", dir);

  assert.deepEqual(findFiles(dir, "solo-progress-errors.log"), [], "Expected no error log files outside .pairingbuddy/");
});

// Scenario: normal-operation-unaffected | Test Case: successful-invocation-still-writes-progress-log
test("successful invocation still writes progress log", (t) => {
  const dir = soloDir(t);

  runHook(SOLO, { tool_name: "Agent", tool_input: { subagent_type: "write-tests" } }, dir);

  const progressLog = pbFile(dir, "solo-progress.log");
  assert.ok(existsSync(progressLog), "Expected solo-progress.log to exist after valid invocation");
  const content = readFileSync(progressLog, "utf8");
  assert.ok(content.includes("write-tests"), `Expected agent name 'write-tests' in progress log, got: ${JSON.stringify(content)}`);
});
