// Tests for render_status reading source files (plan + hooks) instead of STATUS_FILE.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { tempDir } from "../helpers/sandbox.mjs";
import { extractShellFunction, loadFunction, runBash, scriptContent, shq } from "./solo-script.mjs";

// A bash snippet that loads render_status from the real script and calls it in dir. The function needs
// LAST_RENDER_LINES=0 and PLAN_FILE set up, and reads source files (plan + hooks) rather than STATUS_FILE.
function renderStatusScript(dir) {
  return `
set +e
PLAN_FILE=${shq(`${dir}/plan.md`)}
LAST_RENDER_LINES=0
FORCE_COLOR=0
${loadFunction("render_status")}
cd ${shq(dir)}
render_status
`;
}

// TestRenderStatusSourceReading

test("render_status references plan file", () => {
  const functionBody = extractShellFunction(scriptContent(), "render_status");

  assert.ok(functionBody, "render_status function must exist in the script");
  assert.match(functionBody, /\$PLAN_FILE|PLAN_FILE/, "render_status must reference $PLAN_FILE to read the plan");
});

test("render_status has no status file dependency", () => {
  const functionBody = extractShellFunction(scriptContent(), "render_status");

  assert.ok(functionBody, "render_status function must exist in the script");
  assert.doesNotMatch(
    functionBody,
    /\$STATUS_FILE|solo-status/,
    "render_status must not read from STATUS_FILE; it should read source files instead",
  );
});

// TestRenderStatusBehavior

test("render shows task progress from plan", (t) => {
  const dir = tempDir(t, "renderer-sources-");
  writeFileSync(join(dir, "plan.md"), "# Plan\n\n- [x] **Task 1** (completed)\n- [x] Task 2\n- [ ] Task 3 (incomplete)\n");
  mkdirSync(join(dir, ".pairingbuddy"));

  const result = runBash(renderStatusScript(dir), dir);

  assert.ok(
    result.stdout.includes("✓") || result.stdout.includes("Task 1"),
    "render_status must display completed tasks from plan",
  );
  assert.ok(
    result.stdout.includes("2") || result.stdout.includes("3"),
    "render_status must show task counts from plan",
  );
});

test("render degrades when no files", (t) => {
  const dir = tempDir(t, "renderer-sources-");
  mkdirSync(join(dir, ".pairingbuddy"));

  const result = runBash(renderStatusScript(dir), dir);

  assert.ok(
    result.stdout.toLowerCase().includes("initializing"),
    "render_status must show initializing message when no source files exist",
  );
  assert.equal(result.status, 0, "render_status must exit cleanly even with no source files");
});
