// Tests for solo-buddy.sh UX improvements.
//
// Scenarios covered:
// - final-status-on-completion: cleanup() calls render_status before kill to display final status
// - render-status-spinner: braille spinner and TTY-aware rendering
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { tempDir } from "../helpers/sandbox.mjs";
import { extractShellFunction, loadFunction, runBash, runBashFile, scriptContent, shq } from "./solo-script.mjs";

// A temp folder holding .pairingbuddy/solo-status with the given text; returns { dir, statusFile }.
function dirWithStatus(t, statusText) {
  const dir = tempDir(t, "ux-");
  mkdirSync(join(dir, ".pairingbuddy"));
  const statusFile = join(dir, ".pairingbuddy", "solo-status");
  writeFileSync(statusFile, statusText);
  return { dir, statusFile };
}

// TestFinalStatusOnCompletion

test("cleanup calls render_status before kill", () => {
  const functionBody = extractShellFunction(scriptContent(), "cleanup");

  assert.ok(functionBody, "cleanup() function must be defined in the script");
  assert.ok(
    functionBody.includes("render_status"),
    "cleanup() must call render_status to display final status before kill",
  );
});

test("cleanup render before kill ordering", () => {
  const functionBody = extractShellFunction(scriptContent(), "cleanup");

  assert.ok(functionBody, "cleanup() function must be defined in the script");

  const renderPos = functionBody.indexOf("render_status");
  const killMatch = /\bkill\b/.exec(functionBody);

  assert.notEqual(renderPos, -1, "cleanup() must call render_status");
  assert.ok(killMatch, "cleanup() must call kill");
  assert.ok(renderPos < killMatch.index, "render_status must appear before kill in cleanup()");
});

test("final render outputs status content", (t) => {
  const dir = tempDir(t, "ux-");
  const planFile = join(dir, "plan.md");
  writeFileSync(planFile, "# My Plan\n\n- [x] Task 1\n- [x] Task 2\n- [x] Task 3\n- [ ] Task 4\n- [ ] Task 5\n");
  mkdirSync(join(dir, ".pairingbuddy"));
  // cleanup() runs with a fake RENDERER_PID (a background sleep) and PLAN_FILE pointing at the test file; stdout
  // shows that render_status was called and outputs the task progress.
  const content = scriptContent();
  const cleanupBody = extractShellFunction(content, "cleanup");
  const renderBody = extractShellFunction(content, "render_status");
  const wrapper = join(dir, "wrapper.sh");
  writeFileSync(
    wrapper,
    `#!/bin/bash
set +e

PLAN_FILE=${shq(planFile)}
LAST_RENDER_LINES=0
FORCE_COLOR=0
FINAL_RENDERED=false

${renderBody}

${cleanupBody}

# Start a disposable background process for RENDERER_PID
sleep 60 </dev/null >/dev/null 2>&1 &
RENDERER_PID=$!
disown $RENDERER_PID

cleanup
`,
  );
  chmodSync(wrapper, 0o755);

  const result = runBashFile(wrapper, dir);

  assert.ok(
    result.stdout.includes("✓") || result.stdout.includes("3") || result.stdout.includes("5"),
    `cleanup() must call render_status so task progress is output; got stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)}`,
  );
});

// TestOutputFormat

test("output format is stream json", () => {
  assert.ok(scriptContent().includes("--output-format stream-json"), "CLAUDE_ARGS must use --output-format stream-json");
});

// TestRenderStatusSpinner

test("render_status spinner advances each call", (t) => {
  const { dir, statusFile } = dirWithStatus(t, "→ some task");
  // Call render_status twice and capture the output of each call: the spinner character must differ.
  const code = `
set +e
STATUS_FILE=${shq(statusFile)}
LAST_RENDER_LINES=0
SPINNER_INDEX=0
${loadFunction("render_status")}
cd ${shq(dir)}
# First call
output1=$(render_status 2>/dev/null)
# Second call
output2=$(render_status 2>/dev/null)
echo "CALL1:$output1"
echo "CALL2:$output2"
# The spinner chars on each call must differ
if [[ "$output1" != "$output2" ]]; then
    echo "SPINNER_ADVANCED"
else
    echo "SPINNER_SAME"
fi
`;

  const result = runBash(code, dir);

  assert.ok(
    result.stdout.includes("SPINNER_ADVANCED"),
    `render_status spinner must advance on each call (outputs differed check failed); stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)}`,
  );
});

test("render_status spinner uses braille characters", () => {
  const functionBody = extractShellFunction(scriptContent(), "render_status");

  assert.ok(functionBody, "render_status function must exist in the script");
  // Braille spinner characters, e.g. ⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏: the Unicode range U+2800 to U+28FF
  assert.match(
    functionBody,
    /[⠀-⣿]/,
    "render_status must define a braille spinner character set (e.g. ⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏) in the function body",
  );
});

test("render_status no ansi when not tty", (t) => {
  const { dir, statusFile } = dirWithStatus(t, "Task 1/3: running");
  // Call render_status twice: the second call would emit cursor-up ANSI sequences if LAST_RENDER_LINES > 0 after
  // the first call. When not a TTY, both calls must produce plain text with no ANSI codes.
  const code = `
set +e
STATUS_FILE=${shq(statusFile)}
LAST_RENDER_LINES=0
${loadFunction("render_status")}
cd ${shq(dir)}
# First call sets LAST_RENDER_LINES > 0
render_status
# Second call: if render_status does not detect TTY, must not emit ANSI
render_status
`;

  const result = runBash(code, dir);

  assert.ok(
    !result.stdout.includes("\x1b["),
    `render_status must not emit ANSI escape codes when output is not a TTY; got stdout=${JSON.stringify(result.stdout)}`,
  );
});
