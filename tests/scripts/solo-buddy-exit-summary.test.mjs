// Tests for print_exit_summary() in solo-buddy.sh.
//
// Scenarios covered:
// - print-exit-summary-definition: print_exit_summary() exists and has required content
// - exit-summary-call-ordering: function is called at correct point in exit sequence
// - exit-summary-success-output: output shows success indicators and report path, with no PR URL
// - exit-summary-pr-failure-output: no PR failure warning shown, success message still present
// - exit-summary-interrupted-output: output shows failure indicators with exit code and report path
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { tempDir } from "../helpers/sandbox.mjs";
import {
  callsFunction,
  extractShellFunction,
  lastMainBodyIndex,
  loadFunction,
  runBash,
  scriptContent,
  shq,
} from "./solo-script.mjs";

// Runs print_exit_summary from the real script in dir, with the variables the main flow would set, and returns
// stdout and stderr together with the echoed exit code.
function runExitSummary(dir, { claudeExit, prUrl = "", prError = "", reportFile = "" }) {
  const code = `
set +e
CLAUDE_EXIT=${claudeExit}
PR_URL=${shq(prUrl)}
PR_ERROR=${shq(prError)}
REPORT_FILE=${shq(reportFile)}
${loadFunction("print_exit_summary")}
print_exit_summary 2>&1
echo "EXIT:$?"
`;
  const result = runBash(code, dir);
  return { ...result, output: result.stdout + result.stderr };
}

// Writes a report file under dir/.pairingbuddy and returns its path.
function writeReport(dir) {
  const reportFile = join(dir, ".pairingbuddy", "SOLO_BUDDY_REPORT.md");
  mkdirSync(dirname(reportFile), { recursive: true });
  writeFileSync(reportFile, "# Report\n");
  return reportFile;
}

// TestPrintExitSummaryDefinition

test("function defined", () => {
  assert.ok(
    scriptContent().includes("print_exit_summary()"),
    "print_exit_summary function must be defined in solo-buddy.sh",
  );
});

test("references dev tty", () => {
  const functionBody = extractShellFunction(scriptContent(), "print_exit_summary");

  assert.ok(functionBody, "print_exit_summary() function must be defined in the script");
  assert.ok(
    functionBody.includes("/dev/tty"),
    "print_exit_summary must reference /dev/tty to write directly to the terminal",
  );
});

test("graceful without tty", (t) => {
  const dir = tempDir(t, "exit-summary-");

  const result = runExitSummary(dir, { claudeExit: 0 });

  assert.ok(
    result.stdout.includes("EXIT:0"),
    `print_exit_summary must exit with code 0 even when /dev/tty is not available; stdout=${JSON.stringify(result.stdout)} stderr=${JSON.stringify(result.stderr)}`,
  );
});

// TestExitSummaryCallOrdering

test("called after write_final_status", () => {
  const content = scriptContent();
  const writeFinalStatusLine = lastMainBodyIndex(content, callsFunction("write_final_status"));
  const printExitSummaryLine = lastMainBodyIndex(content, callsFunction("print_exit_summary"));

  assert.notEqual(writeFinalStatusLine, null, "write_final_status must be called in the main body of solo-buddy.sh");
  assert.notEqual(printExitSummaryLine, null, "print_exit_summary must be called in the main body of solo-buddy.sh");
  assert.ok(printExitSummaryLine > writeFinalStatusLine, "print_exit_summary must be called after write_final_status");
});

test("called before exit", () => {
  const content = scriptContent();
  const printExitSummaryLine = lastMainBodyIndex(content, callsFunction("print_exit_summary"));
  const exitClaudeExitLine = lastMainBodyIndex(content, (line) => /exit\s+\$CLAUDE_EXIT/.test(line));

  assert.notEqual(printExitSummaryLine, null, "print_exit_summary must be called in the main body of solo-buddy.sh");
  assert.notEqual(exitClaudeExitLine, null, "exit $CLAUDE_EXIT must be present in the main body of solo-buddy.sh");
  assert.ok(printExitSummaryLine < exitClaudeExitLine, "print_exit_summary must be called before exit $CLAUDE_EXIT");
});

// TestExitSummarySuccessOutput

test("success indicator", (t) => {
  const dir = tempDir(t, "exit-summary-");

  const { output } = runExitSummary(dir, { claudeExit: 0 });

  assert.ok(output.includes("✓"), "Output must contain '✓' success indicator when CLAUDE_EXIT=0");
  assert.ok(output.toLowerCase().includes("complete"), "Output must contain 'complete' when CLAUDE_EXIT=0");
});

test("omits pr url", (t) => {
  // publish stages own the PRs, so the PR URL stays out of the summary even when PR_URL is set
  const dir = tempDir(t, "exit-summary-");
  const prUrl = "https://github.com/test/test/pull/42";

  const { output } = runExitSummary(dir, { claudeExit: 0, prUrl });

  assert.ok(output.includes("Session complete"), "the summary must print for the check to count");
  assert.ok(!output.includes(prUrl), `Output must not contain PR URL '${prUrl}'`);
});

test("shows report path", (t) => {
  const dir = tempDir(t, "exit-summary-");
  const reportFile = writeReport(dir);

  const { output } = runExitSummary(dir, { claudeExit: 0, reportFile });

  assert.ok(
    output.includes(reportFile) || output.includes("SOLO_BUDDY_REPORT"),
    "Output must contain report path when report exists",
  );
});

// TestExitSummaryPRFailureOutput

test("no pr failure warning", (t) => {
  const dir = tempDir(t, "exit-summary-");

  const { output } = runExitSummary(dir, { claudeExit: 0, prError: "gh pr create failed" });

  assert.ok(output.includes("Session complete"), "the summary must print for the check to count");
  assert.ok(
    !output.includes("⚠") && !output.includes("gh pr create failed"),
    "Output must not contain a PR warning when PR_ERROR is set",
  );
});

test("still shows success", (t) => {
  const dir = tempDir(t, "exit-summary-");

  const { output } = runExitSummary(dir, { claudeExit: 0, prError: "gh pr create failed" });

  assert.ok(output.includes("✓"), "Output must contain '✓' success indicator even when PR failed");
  assert.ok(output.toLowerCase().includes("complete"), "Output must contain 'complete' even when PR failed");
});

// TestExitSummaryInterruptedOutput

test("failure indicator", (t) => {
  const dir = tempDir(t, "exit-summary-");

  const { output } = runExitSummary(dir, { claudeExit: 1 });

  assert.ok(output.includes("✗"), "Output must contain '✗' failure indicator when CLAUDE_EXIT=1");
  assert.ok(output.toLowerCase().includes("interrupt"), "Output must contain 'interrupt' or similar when CLAUDE_EXIT=1");
});

test("shows exit code", (t) => {
  const dir = tempDir(t, "exit-summary-");

  const { output } = runExitSummary(dir, { claudeExit: 42 });

  assert.ok(output.includes("42"), "Output must contain the exit code number (42) when CLAUDE_EXIT=42");
});

test("shows report on failure", (t) => {
  const dir = tempDir(t, "exit-summary-");
  const reportFile = writeReport(dir);

  const { output } = runExitSummary(dir, { claudeExit: 1, reportFile });

  assert.ok(
    output.includes(reportFile) || output.includes("SOLO_BUDDY_REPORT"),
    "Output must contain report path even on failure",
  );
});
