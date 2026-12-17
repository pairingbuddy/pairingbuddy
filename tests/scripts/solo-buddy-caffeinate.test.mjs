// Tests for solo-buddy caffeinate sleep prevention functionality.
//
// Note: These are structural tests that inspect the shell script source text
// using string/regex matching to verify function definitions, system checks, and
// process handling. This approach is intentionally fragile: if the script
// formatting changes, the tests may break even without a behavioral change.
// The trade-off is accepted because the target is a small, stable shell script
// and source-level checks are the most practical way to assert structural
// properties without a macOS development environment for testing caffeinate
// behavior.
import { test } from "node:test";
import assert from "node:assert/strict";

import { extractMainBody, extractShellFunction, scriptContent } from "./solo-script.mjs";

// TestStartCaffeinateFunction

test("start_caffeinate defined", () => {
  assert.ok(scriptContent().includes("start_caffeinate()"), "start_caffeinate() function must be defined in the script");
});

test("start_caffeinate checks darwin", () => {
  const functionBody = extractShellFunction(scriptContent(), "start_caffeinate");

  assert.ok(functionBody, "start_caffeinate() function must exist in the script");
  assert.match(functionBody, /\b(Darwin|uname)\b/, "start_caffeinate must check for Darwin or use uname to detect macOS");
});

test("start_caffeinate runs caffeinate", () => {
  const functionBody = extractShellFunction(scriptContent(), "start_caffeinate");

  assert.ok(functionBody, "start_caffeinate() function must exist in the script");
  assert.match(functionBody, /\bcaffeinate\b/, "start_caffeinate must invoke the caffeinate command");
});

test("start_caffeinate runs in background", () => {
  const functionBody = extractShellFunction(scriptContent(), "start_caffeinate");

  assert.ok(functionBody, "start_caffeinate() function must exist in the script");
  assert.match(
    functionBody,
    /&\s*$/m,
    "start_caffeinate must launch caffeinate as background process using '&' at end of line",
  );
});

test("start_caffeinate captures pid", () => {
  const functionBody = extractShellFunction(scriptContent(), "start_caffeinate");

  assert.ok(functionBody, "start_caffeinate() function must exist in the script");
  assert.ok(
    functionBody.includes("CAFFEINATE_PID"),
    "start_caffeinate must store caffeinate PID in CAFFEINATE_PID variable",
  );
  assert.match(functionBody, /\$!/, "start_caffeinate must capture PID using $! after background launch");
});

// TestStopCaffeinateFunction

test("stop_caffeinate defined", () => {
  assert.ok(scriptContent().includes("stop_caffeinate()"), "stop_caffeinate() function must be defined in the script");
});

test("stop_caffeinate kills caffeinate pid", () => {
  const functionBody = extractShellFunction(scriptContent(), "stop_caffeinate");

  assert.ok(functionBody, "stop_caffeinate() function must exist in the script");
  assert.ok(functionBody.includes("CAFFEINATE_PID"), "stop_caffeinate must reference CAFFEINATE_PID variable");
});

test("stop_caffeinate uses kill command", () => {
  const functionBody = extractShellFunction(scriptContent(), "stop_caffeinate");

  assert.ok(functionBody, "stop_caffeinate() function must exist in the script");
  assert.match(functionBody, /\bkill\b/, "stop_caffeinate must use kill command to terminate the process");
});

test("stop_caffeinate handles already exited process", () => {
  const functionBody = extractShellFunction(scriptContent(), "stop_caffeinate");

  assert.ok(functionBody, "stop_caffeinate() function must exist in the script");
  assert.match(
    functionBody,
    /2>\/dev\/null|\|\|?\s*true/,
    "stop_caffeinate must handle kill errors with 2>/dev/null or || true guard",
  );
});

// TestCleanupAndCaffeinateIntegration

test("cleanup calls stop_caffeinate", () => {
  const cleanupBody = extractShellFunction(scriptContent(), "cleanup");

  assert.ok(cleanupBody, "cleanup() function must exist in the script");
  assert.ok(
    cleanupBody.includes("stop_caffeinate"),
    "cleanup() must call stop_caffeinate() to clean up the caffeinate process",
  );
});

// TestCaffeinateIntegrationInMainBody

test("start_caffeinate before claude", () => {
  const body = extractMainBody(scriptContent());

  const startCaffeinatePos = body.indexOf("start_caffeinate");
  const claudePos = body.indexOf("claude");

  assert.notEqual(startCaffeinatePos, -1, "solo-buddy.sh main flow must call start_caffeinate");
  assert.notEqual(claudePos, -1, "solo-buddy.sh main flow must invoke claude");
  assert.ok(startCaffeinatePos < claudePos, "start_caffeinate must be called before claude invocation");
});
