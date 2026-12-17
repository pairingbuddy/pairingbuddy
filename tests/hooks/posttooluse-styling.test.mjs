// Tests for solo-progress.mjs color and styling implementation.
//
// Tests verify the styling spec:
// 1. Completed tasks: green (\x1b[32m) ✓ symbol only, task text normal
// 2. Active task: cyan (\x1b[36m) → symbol, task text bold white
// 3. Pending tasks: dim gray (\x1b[2m or \x1b[90m) ○ symbol AND text
// 4. Agent line: the agent name is dim (\x1b[2m), the "Agent:" label is not
// 5. Progress bar fill: cyan (\x1b[36m) █ blocks (was green)
// 6. Progress bar empty: dark gray (\x1b[90m) ░ blocks
// 7. Percentage: bold (\x1b[1m) when > 0%
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { runHook } from "../helpers/run-hook.mjs";
import { planEnv, readSoloStatus, soloDir, splitLines } from "../helpers/sandbox.mjs";

const AGENT_PAYLOAD = { tool_name: "Agent", tool_input: { subagent_type: "test-agent" } };
const ANSI = /\x1b\[[0-9;]*m/g;
const quoted = (value) => JSON.stringify(value);

// The colored solo-status the hook writes for a plan with the given counts.
function coloredStatus(t, checked, unchecked) {
  const dir = soloDir(t);
  runHook(planEnv(dir, checked, unchecked, { FORCE_COLOR: "1" }), AGENT_PAYLOAD, dir);
  return readSoloStatus(dir);
}

describe("task list colors", () => {
  // Format: GREEN ✓ RESET text
  test("completed task green symbol only", (t) => {
    const status = coloredStatus(t, 2, 1);

    const completedLines = splitLines(status).filter((line) => line.includes("Completed task"));
    assert.ok(completedLines.length >= 2, `Expected 2 completed task lines, got: ${quoted(status)}`);
    for (const line of completedLines) {
      assert.ok(/\x1b\[32m[^C]*✓[^C]*\x1b\[0m/.test(line), `Expected green ✓ then reset before text, got: ${quoted(line)}`);
    }
  });

  // Format: CYAN → RESET BOLD_WHITE text RESET
  test("active task cyan symbol bold white text", (t) => {
    const status = coloredStatus(t, 1, 2);

    const activeLine = splitLines(status).find((line) => line.includes("Incomplete task 1"));
    assert.notEqual(activeLine, undefined, `Expected active task line with 'Incomplete task 1', got: ${quoted(status)}`);
    assert.ok(/\x1b\[36m[^\x1b]*→[^\x1b]*\x1b\[0m/.test(activeLine), `Expected cyan → then reset, got: ${quoted(activeLine)}`);
    assert.ok(/\x1b\[1;37m[^\x1b]*Incomplete task 1/.test(activeLine), `Expected bold white before task text, got: ${quoted(activeLine)}`);
  });

  // Each pending task line is wrapped in dim color (\x1b[2m or \x1b[90m).
  test("pending task dim", (t) => {
    const status = coloredStatus(t, 1, 3);

    assert.ok(/(\x1b\[2m|\x1b\[90m).*Incomplete task 2/s.test(status), `Expected dim ANSI code before pending task 2, got: ${quoted(status)}`);
    assert.ok(/(\x1b\[2m|\x1b\[90m).*Incomplete task 3/s.test(status), `Expected dim ANSI code before pending task 3, got: ${quoted(status)}`);
  });

  test("task list indented", (t) => {
    const status = coloredStatus(t, 1, 2);

    const taskLines = splitLines(status).filter((line) => ["✓", "→", "○"].some((symbol) => line.includes(symbol)));
    assert.ok(taskLines.length >= 3, `Expected at least 3 task lines, got: ${quoted(status)}`);
    for (const line of taskLines) {
      const raw = line.replace(ANSI, "");
      assert.ok(raw.startsWith("  "), `Expected task line to start with 2 spaces, got: ${quoted(raw)}`);
    }
  });
});

describe("progress bar colors", () => {
  // The filled blocks of the progress bar are wrapped in the cyan ANSI code, not the old green.
  test("filled bar cyan", (t) => {
    const status = coloredStatus(t, 3, 2);

    const barLine = splitLines(status).find((line) => /^\[\d+\/\d+\]/.test(line));
    assert.notEqual(barLine, undefined, `Expected [N/M] bar line, got: ${quoted(status)}`);
    assert.ok(/\x1b\[36m[^\n]*█/.test(barLine), `Expected cyan before filled bar (█) on bar line, got: ${quoted(barLine)}`);
    assert.ok(!/\x1b\[32m[^\n]*█/.test(barLine), `Expected no green before filled bar on bar line, got: ${quoted(barLine)}`);
  });

  // 3 out of 5 tasks = 60% (non-zero): the percentage is wrapped in the bold ANSI code.
  test("percentage bold when nonzero", (t) => {
    const status = coloredStatus(t, 3, 2);

    assert.ok(/\x1b\[1m[^0]\d*%/.test(status), `Expected bold ANSI code (\\x1b[1m) before non-zero percentage, got: ${quoted(status)}`);
  });

  // 0 out of 3 tasks = 0%: the percentage has no bold formatting.
  test("percentage not bold at zero", (t) => {
    const status = coloredStatus(t, 0, 3);

    const percentageLine = splitLines(status).find((line) => /\[[\d?]+\/[\d?]+\]/.test(line));
    assert.notEqual(percentageLine, undefined, `Expected progress line in: ${quoted(status)}`);
    assert.ok(!/\x1b\[1m.*0%/.test(percentageLine), `Expected NO bold code before 0%, got: ${quoted(percentageLine)}`);
  });
});

describe("agent line dim", () => {
  // Format: Agent: DIM name RESET
  test("agent name dim label normal", (t) => {
    const status = coloredStatus(t, 2, 2);

    const agentLine = splitLines(status).find((line) => line.includes("Agent:"));
    assert.notEqual(agentLine, undefined, `Expected 'Agent:' line in: ${quoted(status)}`);
    assert.ok(/Agent:.*\x1b\[2m/.test(agentLine), `Expected dim after 'Agent:' label, got: ${quoted(agentLine)}`);
    assert.ok(!/\x1b\[2m[^\x1b]*Agent:/.test(agentLine), `'Agent:' label should not be dim, got: ${quoted(agentLine)}`);
  });
});
