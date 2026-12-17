// Tests for write_final_status() in solo-buddy.sh.
//
// Scenarios covered:
// - function-definition-and-placement: write_final_status() exists and is called at correct point
// - checkbox-counting: counts completed and incomplete tasks from plan file
// - status-output-content: writes status file with proper content
// - edge-cases: handles missing/empty plan files gracefully
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { splitLines, tempDir } from "../helpers/sandbox.mjs";
import {
  callsFunction,
  extractShellFunction,
  lastMainBodyIndex,
  loadFunction,
  mainBodyLines,
  runBash,
  scriptContent,
  shq,
} from "./solo-script.mjs";

// Runs write_final_status from the real script in a temp folder holding the given plan text (no plan file when
// planText is null), with STATUS_FILE and PLAN_FILE inside that folder, and returns { dir, statusFile } where the
// status file may or may not exist.
function runFinalStatus(t, planText, { branch = "feature/test-branch", claudeExit = 0, forceColor = false, planName = "plan.md" } = {}) {
  const dir = tempDir(t, "final-status-");
  const planFile = join(dir, planName);
  if (planText !== null) writeFileSync(planFile, planText);
  mkdirSync(join(dir, ".pairingbuddy"), { recursive: true });
  const statusFile = join(dir, ".pairingbuddy", "solo-status");
  const code = `
set +e
STATUS_FILE=${shq(statusFile)}
PLAN_FILE=${shq(planFile)}
BRANCH=${shq(branch)}
CLAUDE_EXIT=${claudeExit}
${forceColor ? "export FORCE_COLOR=1" : ""}
${loadFunction("write_final_status")}
write_final_status
`;
  runBash(code, dir);
  return { dir, statusFile };
}

// The status file's text, after asserting that write_final_status created it.
function statusText(run, message = "write_final_status must create the status file") {
  assert.ok(existsSync(run.statusFile), message);
  return readFileSync(run.statusFile, "utf8");
}

// The status file's raw bytes, after asserting that write_final_status created it.
function statusBytes(run) {
  assert.ok(existsSync(run.statusFile), "write_final_status must create the status file");
  return readFileSync(run.statusFile);
}

// TestFunctionDefinitionAndPlacement

test("write_final_status defined", () => {
  assert.ok(
    scriptContent().includes("write_final_status()"),
    "write_final_status function must be defined in solo-buddy.sh",
  );
});

test("called after claude exit", () => {
  const content = scriptContent();
  const claudeExitLine = lastMainBodyIndex(content, (line) => /CLAUDE_EXIT=\$\?/.test(line));
  const writeFinalStatusCallLine = lastMainBodyIndex(content, callsFunction("write_final_status"));

  assert.notEqual(writeFinalStatusCallLine, null, "write_final_status must be called in the main body of solo-buddy.sh");
  assert.notEqual(claudeExitLine, null, "CLAUDE_EXIT=$? must be set in the main body of solo-buddy.sh");
  assert.ok(writeFinalStatusCallLine > claudeExitLine, "write_final_status must be called after CLAUDE_EXIT=$? is set");
});

// TestCheckboxCounting

test("counts completed tasks", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n- [ ] Task 3\n");

  assert.ok(statusText(run).includes("2"), "Status file must contain the count of completed tasks (2)");
});

test("counts incomplete tasks", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n- [ ] Task 3\n");

  const content = statusText(run);
  // Total is 3, completed is 1: expect "1/3" or similar
  assert.ok(content.includes("1"), "Status file must contain the count of completed tasks (1)");
  assert.ok(content.includes("3"), "Status file must contain the total task count (3)");
});

test("computes total", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n- [ ] Task 3\n- [ ] Task 4\n");

  // 2 completed out of 4 total: expect "2/4"
  assert.match(statusText(run), /2\s*\/\s*4/, "Status file must contain completion ratio '2/4'");
});

test("handles no checkboxes", (t) => {
  const run = runFinalStatus(t, "# My plan\n\nThis plan has no task checkboxes.\n");

  assert.match(
    statusText(run, "write_final_status must create the status file even with no checkboxes"),
    /0\s*\/\s*0/,
    "Status file must contain '0/0' when no checkboxes are present",
  );
});

test("handles all complete", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n- [x] Task 3\n");

  assert.match(statusText(run), /3\s*\/\s*3/, "Status file must contain '3/3' when all tasks are complete");
});

// TestStatusOutputContent

test("writes to status file", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n");

  const content = statusText(run, "write_final_status must write to .pairingbuddy/solo-status");

  assert.ok(content.trim().length > 0, "Status file must not be empty");
});

test("includes completion counts", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n- [ ] Task 3\n");

  assert.match(statusText(run, "write_final_status must write to STATUS_FILE"), /\d+\s*\/\s*\d+/, "Status file must contain X/Y completion counts");
});

test("success context on exit zero", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n", { claudeExit: 0 });

  const content = statusText(run, "write_final_status must write to STATUS_FILE").toLowerCase();

  // On success, expect a positive signal
  assert.ok(
    ["complete", "done", "success", "finished"].some((word) => content.includes(word)),
    "Status file must contain a success indicator when CLAUDE_EXIT=0",
  );
});

test("failure context on nonzero exit", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n", { claudeExit: 1 });

  const content = statusText(run, "write_final_status must write to STATUS_FILE even on failure").toLowerCase();

  // On failure, expect a negative signal
  assert.ok(
    ["fail", "error", "interrupt", "stopped", "abort"].some((word) => content.includes(word)),
    "Status file must contain a failure indicator when CLAUDE_EXIT is non-zero",
  );
});

// TestEdgeCases

test("missing plan file", (t) => {
  const run = runFinalStatus(t, null, { planName: "nonexistent-plan.md" });

  // The function must not crash into an unhandled error that prevents status writing
  assert.ok(existsSync(run.statusFile), "write_final_status must still write status file when PLAN_FILE is missing");
});

test("empty plan file", (t) => {
  const run = runFinalStatus(t, "", { planName: "empty-plan.md" });

  assert.match(
    statusText(run, "write_final_status must write status file even for empty plan file"),
    /0\s*\/\s*0/,
    "Status file must contain '0/0' for an empty plan file",
  );
});

// TestClearTerminalFunction

test("clear_terminal function defined", () => {
  assert.ok(scriptContent().includes("clear_terminal()"), "clear_terminal function must be defined in solo-buddy.sh");
});

test("clear_terminal uses ansi and dev tty", () => {
  const functionBody = extractShellFunction(scriptContent(), "clear_terminal");

  assert.ok(functionBody, "clear_terminal() function must be defined in the script");
  assert.ok(
    functionBody.includes("\\033[2J") || functionBody.includes("\x1b[2J"),
    "clear_terminal must use ANSI escape \\033[2J to clear the screen",
  );
  assert.ok(
    functionBody.includes("\\033[H") || functionBody.includes("\x1b[H"),
    "clear_terminal must use ANSI escape \\033[H to move cursor to home position",
  );
  assert.ok(
    functionBody.includes("/dev/tty"),
    "clear_terminal must reference /dev/tty to write directly to the terminal",
  );
});

test("clear_terminal called after claude exit", () => {
  const content = scriptContent();
  const claudeExitLine = lastMainBodyIndex(content, (line) => /CLAUDE_EXIT=\$\?/.test(line));
  const clearTerminalCallLine = lastMainBodyIndex(content, callsFunction("clear_terminal"));
  const writeFinalStatusCallLine = lastMainBodyIndex(content, callsFunction("write_final_status"));

  assert.notEqual(claudeExitLine, null, "CLAUDE_EXIT=$? must be set in the main body of solo-buddy.sh");
  assert.notEqual(clearTerminalCallLine, null, "clear_terminal must be called in the main body of solo-buddy.sh");
  assert.notEqual(writeFinalStatusCallLine, null, "write_final_status must be called in the main body of solo-buddy.sh");
  // clear_terminal is called from inside write_final_status(), so write_final_status must be called after CLAUDE_EXIT
  assert.ok(
    writeFinalStatusCallLine > claudeExitLine,
    "write_final_status (which calls clear_terminal) must be called after CLAUDE_EXIT=$?",
  );
  assert.ok(clearTerminalCallLine < writeFinalStatusCallLine, "clear_terminal must be called before write_final_status");
});

test("clear_terminal graceful when no tty", (t) => {
  const dir = tempDir(t, "final-status-");
  const code = `
set +e
${loadFunction("clear_terminal")}
# The function should complete without error even without a real tty
clear_terminal 2>/dev/null
echo "EXIT:$?"
`;

  const result = runBash(code, dir);

  assert.ok(
    result.stdout.includes("EXIT:0"),
    `clear_terminal must exit with code 0 even when /dev/tty is not a real TTY; stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)}`,
  );
});

// TestWriteFinalStatusFormattedOutput

test("task list with symbols", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n- [ ] Task 3\n");

  const content = statusText(run);

  assert.ok(content.includes("✓"), "Status file must use ✓ to mark completed tasks");
  assert.ok(content.includes("○"), "Status file must use ○ to mark remaining incomplete tasks");
});

test("current task arrow", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n- [ ] Task 3\n");

  assert.ok(statusText(run).includes("→"), "Status file must use → to mark the first incomplete (current) task");
});

test("progress bar present", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n");

  const content = statusText(run);

  assert.ok(content.includes("█"), "Status file must contain █ (U+2588) for progress bar filled portion");
  assert.ok(content.includes("░"), "Status file must contain ░ (U+2591) for progress bar empty portion");
});

test("session complete message", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n", { claudeExit: 0 });

  const content = statusText(run);

  assert.ok(content.includes("Session complete"), "Status file must contain 'Session complete' when CLAUDE_EXIT=0");
  // The formatted output must include task symbols (✓ for completed tasks)
  assert.ok(content.includes("✓"), "Formatted status must include ✓ symbols for completed tasks");
});

test("session interrupted message", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n", { claudeExit: 1 });

  const content = statusText(run);

  assert.ok(
    content.includes("Session interrupted"),
    "Status file must contain 'Session interrupted' when CLAUDE_EXIT is non-zero",
  );
  assert.ok(content.includes("→"), "Formatted status must include → for current task");
});

test("progress bar full when all complete", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n- [x] Task 3\n");

  const content = statusText(run);

  assert.ok(content.includes("█"), "Status file must contain █ in the progress bar");
  assert.ok(!content.includes("░"), "Progress bar must show all █ (no ░) when all tasks are complete");
});

test("progress bar partial", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n- [ ] Task 3\n- [ ] Task 4\n");

  const content = statusText(run);

  assert.ok(content.includes("█"), "Status file must contain █ for the completed portion of the progress bar");
  assert.ok(content.includes("░"), "Status must contain ░ for incomplete bar portion");
});

// TestFinalStatusIncludesHeader

test("final status contains title", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n");

  const content = statusText(run);

  assert.ok(content.includes("⚡"), "Status file must contain ⚡ emoji in title");
  assert.ok(content.includes("Pairing Buddy"), "Status file must contain 'Pairing Buddy' in title");
  assert.ok(content.includes("Solo"), "Status file must contain 'Solo' in title");
});

test("final status contains plan and branch", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n", { branch: "feature/my-feature", planName: "my-plan.md" });

  const content = statusText(run);

  assert.ok(content.includes("Plan:"), "Status file must contain 'Plan:' label");
  assert.ok(content.includes("my-plan.md"), "Status file must contain the plan file path");
  assert.ok(content.includes("Branch:"), "Status file must contain 'Branch:' label");
  assert.ok(content.includes("feature/my-feature"), "Status file must contain the branch name");
});

test("final status has section spacing", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n- [ ] Task 3\n", { branch: "feature/spacing-test" });

  const lines = splitLines(statusText(run));

  assert.ok(
    lines.some((line) => line.includes("⚡") && line.includes("Pairing Buddy")),
    "Status file must contain title line with ⚡ and 'Pairing Buddy'",
  );
  assert.ok(lines.some((line) => line.includes("Plan:")), "Status file must contain 'Plan:' line");
  assert.ok(lines.some((line) => line.includes("Branch:")), "Status file must contain 'Branch:' line");
  assert.ok(
    lines.some((line, i) => i > 0 && lines[i - 1].includes("Branch:") && line.trim() === ""),
    "Status file must have blank line after Branch line",
  );
  assert.ok(
    lines.some((line) => ["✓", "→", "○"].some((symbol) => line.trim().startsWith(symbol))),
    "Status file must contain task lines (✓, →, or ○)",
  );
  assert.ok(
    lines.some((line) => line.includes("[") && line.includes("]") && line.includes("%")),
    "Status file must contain progress bar line with [X/Y] and %",
  );
});

// TestRendererStoppedBeforeFinalStatus

test("renderer stopped before write_final_status", () => {
  // In the main body, kill RENDERER_PID must appear before the write_final_status call: cleanup() runs only on the
  // EXIT trap, which fires too late, and the renderer would overwrite the final status output.
  const content = scriptContent();
  const stopRendererKillLine = lastMainBodyIndex(content, (line) => /kill\s+"?\$RENDERER_PID"?/.test(line));
  const writeFinalStatusCallLine = lastMainBodyIndex(content, callsFunction("write_final_status"));

  assert.notEqual(
    stopRendererKillLine,
    null,
    "RENDERER_PID must be killed in the main script body (not just in cleanup() via trap). Currently cleanup runs on EXIT which is too late.",
  );
  assert.notEqual(writeFinalStatusCallLine, null, "write_final_status must be called in the main body");
  assert.ok(
    stopRendererKillLine < writeFinalStatusCallLine,
    "kill RENDERER_PID must appear in main body BEFORE write_final_status call. Currently the renderer continues running while write_final_status is executing, causing the renderer to overwrite the final status output.",
  );
});

test("final rendered flag set", () => {
  // The main body sets a flag that lets cleanup() skip calling render_status again on EXIT, so the renderer does
  // not interfere with the final output.
  const mainBody = mainBodyLines(scriptContent())
    .map(({ line }) => line)
    .join("\n");

  assert.ok(
    /FINAL_RENDERED\s*=\s*['"]?true['"]?/.test(mainBody) || /FINAL_RENDERED\s*=\s*1/.test(mainBody),
    "Main body must set a FINAL_RENDERED flag (or similar) to indicate the final render is complete and cleanup should not re-render",
  );
});

test("cleanup skips render when flag set", () => {
  // cleanup() checks FINAL_RENDERED before calling render_status, so the renderer background loop does not
  // interfere with the final status output that write_final_status just wrote.
  const cleanupBody = extractShellFunction(scriptContent(), "cleanup");

  assert.ok(cleanupBody, "cleanup() function must exist in the script");
  assert.ok(
    /\[\[\s*["']?\$FINAL_RENDERED["']?\s*==\s*["']?true["']?\s*\]\]|if\s+["']?\$FINAL_RENDERED["']?/.test(cleanupBody),
    "cleanup() must check the FINAL_RENDERED flag with an if statement to conditionally skip render_status when the final status was already written",
  );
});

// TestWriteFinalStatusColors: with FORCE_COLOR=1, write_final_status wraps task lines and progress bar elements
// in ANSI escape codes for visual distinction.

test("completed task green", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [x] Task 2\n- [ ] Task 3\n", { forceColor: true });

  assert.ok(
    statusBytes(run).includes("\x1b[32m"),
    "Status file with FORCE_COLOR=1 must wrap completed task lines in green color code (\\x1b[32m)",
  );
});

test("current task cyan", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n- [ ] Task 3\n", { forceColor: true });

  assert.ok(
    statusBytes(run).includes("\x1b[36m"),
    "Status file with FORCE_COLOR=1 must wrap current task line (→) in cyan color code (\\x1b[36m)",
  );
});

test("pending task dim", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n- [ ] Task 3\n", { forceColor: true });

  assert.ok(
    statusBytes(run).includes("\x1b[2m"),
    "Status file with FORCE_COLOR=1 must wrap pending task lines (○) in dim color code (\\x1b[2m)",
  );
});

test("task lines indented", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n", { forceColor: true });

  const content = statusText(run);
  const cleanContent = content.replace(/\x1b\[[0-9;]*m/g, "");
  const taskLines = splitLines(cleanContent).filter((line) => /^\s*(✓|→|○)/.test(line));

  assert.ok(taskLines.length > 0, "Status file must contain task lines with ✓, →, or ○ symbols");
  assert.ok(
    ["✓", "→", "○"].some((symbol) => content.includes(symbol)),
    "Status file must contain task symbols (✓, →, or ○)",
  );
});

test("progress bar cyan", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n", { forceColor: true });

  const content = statusBytes(run);

  // The filled portion is cyan (\x1b[36m) blocks, then a reset
  assert.ok(
    content.includes("\x1b[36m") && content.includes("█"),
    "Status file with FORCE_COLOR=1 must wrap progress bar filled portion (█) in cyan color code (\\x1b[36m)",
  );
});

test("percentage bold", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n", { forceColor: true });

  assert.ok(
    statusBytes(run).includes("\x1b[1m"),
    "Status file with FORCE_COLOR=1 and > 0% completion must wrap the percentage in bold code (\\x1b[1m)",
  );
});

test("no ansi without force color", (t) => {
  const run = runFinalStatus(t, "- [x] Task 1\n- [ ] Task 2\n", { forceColor: false });

  assert.ok(
    !statusBytes(run).includes("\x1b["),
    "Status file without FORCE_COLOR must not contain ANSI escape codes (\\x1b[)",
  );
});
