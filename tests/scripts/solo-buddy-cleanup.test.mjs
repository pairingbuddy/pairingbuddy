// Tests for solo-buddy cleanup functionality.
//
// Note: Most tests here are structural: they inspect the shell script source text
// using string/regex matching to verify function definitions, kill commands, and trap
// registrations. This approach is intentionally fragile: if the script formatting
// changes (e.g., spacing, function-definition style) the tests may break even without
// a behavioral change. The trade-off is accepted because the target is a small,
// stable shell script and source-level checks are the most practical way to assert
// structural properties without executing the script. The integration test
// (renderer process killed on exit) provides the authoritative behavioral check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { tempDir } from "../helpers/sandbox.mjs";
import { extractMainBody, extractShellFunction, runBashFile, scriptContent, shq } from "./solo-script.mjs";

// TestCleanupFunctionDefinition

test("cleanup function exists", () => {
  assert.ok(scriptContent().includes("cleanup()"), "cleanup() function must be defined in the script");
});

test("cleanup kills renderer pid", () => {
  const functionBody = extractShellFunction(scriptContent(), "cleanup");

  assert.ok(functionBody.includes("RENDERER_PID"), "cleanup function must reference RENDERER_PID variable");
});

test("cleanup uses kill command", () => {
  const functionBody = extractShellFunction(scriptContent(), "cleanup");

  assert.match(functionBody, /\bkill\b/, "cleanup function must use kill command to terminate the process");
});

test("cleanup handles already exited process", () => {
  const functionBody = extractShellFunction(scriptContent(), "cleanup");

  assert.match(
    functionBody,
    /2>\/dev\/null|\|\|?\s*true/,
    "cleanup function must handle kill errors with 2>/dev/null or || true guard",
  );
});

// TestTrapRegistration

test("trap registered for exit", () => {
  assert.match(
    scriptContent(),
    /trap\s+.*cleanup.*EXIT/,
    "script must register trap for EXIT signal that invokes cleanup",
  );
});

test("trap registered for sigterm", () => {
  assert.match(
    scriptContent(),
    /trap\s+.*cleanup.*(SIGTERM|TERM)/,
    "script must register trap for SIGTERM signal that invokes cleanup",
  );
});

test("trap registered for sigint", () => {
  assert.match(
    scriptContent(),
    /trap\s+.*cleanup.*(SIGINT|INT)/,
    "script must register trap for SIGINT signal that invokes cleanup",
  );
});

// TestTrapAndCleanupIntegration

test("trap set after start_renderer", () => {
  const body = extractMainBody(scriptContent());

  const startRendererPos = body.indexOf("start_renderer");
  const trapPos = body.indexOf("trap");

  assert.notEqual(startRendererPos, -1, "solo-buddy.sh main flow must call start_renderer");
  assert.notEqual(trapPos, -1, "solo-buddy.sh main flow must set up trap");
  assert.ok(startRendererPos < trapPos, "trap must be registered after start_renderer is called so RENDERER_PID is populated");
});

test("renderer process killed on exit", (t) => {
  const cleanupBody = extractShellFunction(scriptContent(), "cleanup");
  const dir = tempDir(t, "cleanup-");
  const pidFile = join(dir, "renderer.pid");

  // A wrapper that loads the real cleanup() function, starts a long-lived background process, disowns it so it
  // survives shell exit without cleanup, records the PID, then calls cleanup() explicitly and checks the process
  // is gone. The background sleep is redirected away from the inherited pipe fds so the subprocess does not block
  // waiting for them to close.
  const wrapper = join(dir, "wrapper.sh");
  writeFileSync(
    wrapper,
    `#!/bin/bash
set +e

# Load cleanup() extracted from the real script by the test helper
${cleanupBody}

# Start a long-lived background process with all fds closed so it does not
# hold the test's pipe open.  disown ensures the shell does not send SIGHUP.
sleep 60 </dev/null >/dev/null 2>&1 &
RENDERER_PID=$!
disown $RENDERER_PID
echo "$RENDERER_PID" > ${shq(pidFile)}

# Call cleanup - it must kill RENDERER_PID
cleanup

# Check whether the process is still running
if kill -0 "$RENDERER_PID" 2>/dev/null; then
    echo "PROCESS_ALIVE"
else
    echo "PROCESS_DEAD"
fi
exit 0
`,
  );
  chmodSync(wrapper, 0o755);

  const result = runBashFile(wrapper, dir);

  assert.ok(
    result.stdout.includes("PROCESS_DEAD"),
    `cleanup() function must kill RENDERER_PID; got stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)}`,
  );
});
