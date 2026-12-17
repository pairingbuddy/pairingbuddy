// Tests for solo-buddy renderer functionality.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { tempDir } from "../helpers/sandbox.mjs";
import { extractMainBody, extractShellFunction, loadFunction, runBash, scriptContent, shq } from "./solo-script.mjs";

// A bash snippet that loads render_status from the real script and calls it in dir, with STATUS_FILE set to the
// expected path inside dir so the function works in isolation.
function renderStatusScript(dir) {
  return `
set +e
STATUS_FILE=${shq(`${dir}/.pairingbuddy/solo-status`)}
${loadFunction("render_status")}
cd ${shq(dir)}
render_status
`;
}

// A bash snippet that loads render_status and calls it in dir, reading the plan file at planFile.
function renderStatusFromPlanScript(dir, planFile) {
  return `
set +e
PLAN_FILE=${shq(planFile)}
LAST_RENDER_LINES=0
FORCE_COLOR=0
${loadFunction("render_status")}
cd ${shq(dir)}
render_status
`;
}

// A temp folder with a plan file holding the given text and the .pairingbuddy folder; returns { dir, planFile }.
function dirWithPlan(t, planText) {
  const dir = tempDir(t, "renderer-");
  const planFile = join(dir, "plan.md");
  writeFileSync(planFile, planText);
  mkdirSync(join(dir, ".pairingbuddy"));
  return { dir, planFile };
}

// TestRenderStatusFunction

test("render_status displays file contents", (t) => {
  const { dir, planFile } = dirWithPlan(t, "# Plan\n\n- [x] Task 1\n- [ ] Task 2\n");

  const result = runBash(renderStatusFromPlanScript(dir, planFile), dir);

  assert.ok(result.stdout.includes("Task") || result.stdout.includes("1"), result.stdout);
});

test("render_status waiting message when no file", (t) => {
  const dir = tempDir(t, "renderer-");

  const result = runBash(renderStatusScript(dir), dir);

  assert.ok(result.stdout.toLowerCase().includes("initializing"), result.stdout);
});

// TestStartRendererFunction

test("start_renderer runs in background", () => {
  const content = scriptContent();
  assert.ok(content.includes("start_renderer"), "start_renderer function must exist in the script");

  const functionBody = extractShellFunction(content, "start_renderer");

  assert.match(
    functionBody,
    /&\s*$/m,
    "start_renderer must launch renderer as background process using '&' at end of line",
  );
});

test("start_renderer captures pid", () => {
  const content = scriptContent();
  assert.ok(content.includes("start_renderer"), "start_renderer function must exist in the script");

  const functionBody = extractShellFunction(content, "start_renderer");

  assert.match(functionBody, /\$!/, "start_renderer must capture PID using $! after background launch");
});

// TestRendererIntegration

test("renderer started after claude launch", () => {
  const body = extractMainBody(scriptContent());

  assert.ok(body.includes("start_renderer"), "solo-buddy.sh main flow must call start_renderer (not just define it)");
});

test("renderer loops with sleep interval", () => {
  const content = scriptContent();
  assert.ok(content.includes("start_renderer"), "start_renderer function must exist in the script");

  const functionBody = extractShellFunction(content, "start_renderer");

  assert.match(functionBody, /\bsleep\b/, "start_renderer must include a sleep call for the render loop interval");
});

// TestRenderStatusAnsiUpdate

test("render_status uses ansi cursor up", () => {
  const functionBody = extractShellFunction(scriptContent(), "render_status");

  assert.ok(functionBody, "render_status function must exist in the script");
  assert.match(
    functionBody,
    /(\\033|\\e|\x1b)\[[\d;]*A/,
    "render_status must use ANSI cursor-up escape sequence (e.g. \\033[<n>A)",
  );
});

test("render_status uses ansi clear line", () => {
  const functionBody = extractShellFunction(scriptContent(), "render_status");

  assert.ok(functionBody, "render_status function must exist in the script");
  assert.match(
    functionBody,
    /(\\033|\\e|\x1b)\[[\d;]*K/,
    "render_status must use ANSI clear-line escape sequence (e.g. \\033[2K)",
  );
});

test("render_status no separator line", () => {
  const functionBody = extractShellFunction(scriptContent(), "render_status");

  assert.ok(functionBody, "render_status function must exist in the script");
  assert.doesNotMatch(
    functionBody,
    /echo\s+['"][-]{3,}/,
    "render_status must not print separator lines like '---...'",
  );
});

test("render_status still displays file contents", (t) => {
  const { dir, planFile } = dirWithPlan(t, "# Plan\n\n- [x] Task A\n- [x] Task B\n- [ ] Task C\n");

  const result = runBash(renderStatusFromPlanScript(dir, planFile), dir);

  assert.ok(
    result.stdout.includes("Task") || result.stdout.includes("2") || result.stdout.includes("3"),
    result.stdout,
  );
});

test("render_status still shows waiting when no file", (t) => {
  const dir = tempDir(t, "renderer-");

  const result = runBash(renderStatusScript(dir), dir);

  assert.ok(result.stdout.toLowerCase().includes("initializing"), result.stdout);
});
