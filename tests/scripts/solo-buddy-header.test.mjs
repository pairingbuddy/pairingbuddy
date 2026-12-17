// Tests for print_header() in solo-buddy.sh.
//
// Scenarios covered:
// - print-header-definition: print_header() exists and has required content
// - startup-call-ordering: print_header is called at correct point in startup sequence
// - print-header-behavioral: running print_header produces expected output
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { splitLines, tempDir } from "../helpers/sandbox.mjs";
import {
  callsFunction,
  extractShellFunction,
  lastMainBodyIndex,
  loadFunction,
  runBash,
  scriptContent,
  shq,
} from "./solo-script.mjs";

// A bash snippet that loads print_header from the real script and calls it, with PLAN_FILE and BRANCH set so the
// function works in isolation.
function printHeaderScript(planFile, branch) {
  return `
set +e
PLAN_FILE=${shq(planFile)}
BRANCH=${shq(branch)}
export FORCE_COLOR="\${FORCE_COLOR:-}"
${loadFunction("print_header")}
print_header
`;
}

// A temp folder with a one-task plan file named planName; returns { dir, planFile }.
function dirWithPlan(t, planName = "plan.md") {
  const dir = tempDir(t, "header-");
  const planFile = join(dir, planName);
  writeFileSync(planFile, "- [ ] Task 1\n");
  return { dir, planFile };
}

// TestPrintHeaderDefinition

test("print_header function exists", () => {
  assert.ok(scriptContent().includes("print_header()"), "print_header function must be defined in solo-buddy.sh");
});

test("print_header writes to dev tty", () => {
  const functionBody = extractShellFunction(scriptContent(), "print_header");

  assert.ok(functionBody, "print_header() function must be defined in the script");
  assert.ok(
    functionBody.includes("/dev/tty"),
    "print_header must reference /dev/tty to write directly to the terminal",
  );
});

test("print_header includes branding", () => {
  const functionBody = extractShellFunction(scriptContent(), "print_header");

  assert.ok(functionBody, "print_header() function must be defined in the script");
  assert.ok(
    functionBody.includes("Pairing Buddy") || functionBody.toLowerCase().includes("pairing buddy"),
    "print_header must include 'Pairing Buddy' branding",
  );
  assert.ok(
    functionBody.includes("Solo") || functionBody.toLowerCase().includes("solo"),
    "print_header must include 'Solo' branding",
  );
});

test("print_header includes plan path", () => {
  const functionBody = extractShellFunction(scriptContent(), "print_header");

  assert.ok(functionBody, "print_header() function must be defined in the script");
  assert.ok(
    functionBody.includes("PLAN_FILE"),
    "print_header must reference the PLAN_FILE variable to show the plan path",
  );
});

test("print_header includes branch", () => {
  const functionBody = extractShellFunction(scriptContent(), "print_header");

  assert.ok(functionBody, "print_header() function must be defined in the script");
  assert.ok(
    functionBody.includes("BRANCH") || functionBody.includes("git branch"),
    "print_header must reference the branch name via BRANCH variable or git command",
  );
});

// TestStartupCallOrdering

// The index of the last main-body call of each named function, so the ordering of the calls can be compared.
function callIndexes(...names) {
  const content = scriptContent();
  return names.map((name) => lastMainBodyIndex(content, callsFunction(name)));
}

test("clear_terminal before start_renderer", () => {
  const [clearTerminalLine, startRendererLine] = callIndexes("clear_terminal", "start_renderer");

  assert.notEqual(clearTerminalLine, null, "clear_terminal must be called in the main body");
  assert.notEqual(startRendererLine, null, "start_renderer must be called in the main body");
  assert.ok(clearTerminalLine < startRendererLine, "clear_terminal must be called before start_renderer");
});

test("print_header before start_renderer", () => {
  const [printHeaderLine, startRendererLine] = callIndexes("print_header", "start_renderer");

  assert.notEqual(printHeaderLine, null, "print_header must be called in the main body");
  assert.notEqual(startRendererLine, null, "start_renderer must be called in the main body");
  assert.ok(printHeaderLine < startRendererLine, "print_header must be called before start_renderer");
});

test("header after clear", () => {
  const [clearTerminalLine, printHeaderLine] = callIndexes("clear_terminal", "print_header");

  assert.notEqual(clearTerminalLine, null, "clear_terminal must be called in the main body");
  assert.notEqual(printHeaderLine, null, "print_header must be called in the main body");
  assert.ok(printHeaderLine > clearTerminalLine, "print_header must be called after clear_terminal");
});

// TestPrintHeaderBehavioral

test("output contains branding", (t) => {
  const { dir, planFile } = dirWithPlan(t);

  const result = runBash(printHeaderScript(planFile, "main"), dir);

  const output = result.stdout + result.stderr;
  assert.ok(
    output.includes("Pairing Buddy") || output.toLowerCase().includes("pairing buddy"),
    "print_header output must contain 'Pairing Buddy' branding",
  );
  assert.ok(
    output.includes("Solo") || output.toLowerCase().includes("solo"),
    "print_header output must contain 'Solo' branding",
  );
});

test("output contains plan path", (t) => {
  const { dir, planFile } = dirWithPlan(t, "test-plan.md");

  const result = runBash(printHeaderScript(planFile, "main"), dir);

  const output = result.stdout + result.stderr;
  assert.ok(
    output.includes("test-plan.md") || output.includes(planFile),
    "print_header output must contain the plan file path",
  );
});

test("output contains branch name", (t) => {
  const { dir, planFile } = dirWithPlan(t);
  const branchName = "feature/awesome-feature";

  const result = runBash(printHeaderScript(planFile, branchName), dir);

  const output = result.stdout + result.stderr;
  assert.ok(
    output.toLowerCase().includes("awesome") || output.includes(branchName),
    "print_header output must contain the branch name or a derived version",
  );
});

test("graceful without tty", (t) => {
  const { dir, planFile } = dirWithPlan(t);

  const result = runBash(`${printHeaderScript(planFile, "main")}\necho "EXIT:$?"`, dir);

  assert.ok(
    result.stdout.includes("EXIT:0"),
    `print_header must exit with code 0 even when /dev/tty is not available; stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)}`,
  );
});

// TestPrintHeaderStyling

// Runs print_header on a feature branch, with FORCE_COLOR=1 when forceColor, and returns its stdout.
function runHeader(t, forceColor = true) {
  const { dir, planFile } = dirWithPlan(t);
  const code = `
set +e
PLAN_FILE=${shq(planFile)}
BRANCH='feature/test-branch'
${forceColor ? "export FORCE_COLOR=1" : ""}
${loadFunction("print_header")}
print_header
`;
  return runBash(code, dir).stdout;
}

test("title has lightning bolt", (t) => {
  const output = runHeader(t);

  assert.ok(output.includes("⚡"), `Expected ⚡ in title, got: ${JSON.stringify(output)}`);
});

test("lightning bolt yellow", (t) => {
  const output = runHeader(t, true);

  assert.match(output, /\x1b\[33m[^\x1b]*⚡/, `Expected yellow ANSI before ⚡, got: ${JSON.stringify(output)}`);
});

test("blank line after title", (t) => {
  const lines = splitLines(runHeader(t, false));

  assert.ok(lines.length >= 4, `Expected >= 4 lines, got: ${JSON.stringify(lines)}`);
  // Title is line 0, line 1 should be blank
  assert.equal(lines[1].trim(), "", `Expected blank line after title, got: ${JSON.stringify(lines)}`);
});

test("plan value dim", (t) => {
  const output = runHeader(t, true);

  const planLine = splitLines(output).find((line) => line.includes("Plan:"));
  assert.ok(planLine !== undefined, `Expected Plan: line, got: ${JSON.stringify(output)}`);
  assert.match(planLine, /Plan:.*\x1b\[2m/, `Expected dim after Plan: label, got: ${JSON.stringify(planLine)}`);
});

test("branch value dim", (t) => {
  const output = runHeader(t, true);

  const branchLine = splitLines(output).find((line) => line.includes("Branch:"));
  assert.ok(branchLine !== undefined, `Expected Branch: line, got: ${JSON.stringify(output)}`);
  assert.match(branchLine, /Branch:.*\x1b\[2m/, `Expected dim after Branch: label, got: ${JSON.stringify(branchLine)}`);
});

test("blank line after branch", (t) => {
  const lines = splitLines(runHeader(t, false));

  const branchIdx = lines.findIndex((line) => line.includes("Branch:"));
  assert.notEqual(branchIdx, -1, `Expected Branch: line, got: ${JSON.stringify(lines)}`);
  assert.ok(branchIdx + 1 < lines.length, `Expected line after Branch:, got: ${JSON.stringify(lines)}`);
  assert.equal(lines[branchIdx + 1].trim(), "", `Expected blank line after Branch:, got: ${JSON.stringify(lines)}`);
});
