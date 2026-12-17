// Test PostToolUse hook progress bar formatting.
//
// Validates that the solo-status file displays progress in the correct format:
// - Known progress: '[N/M] <visual bar> XX%\nAgent: <name>'
// - Unknown progress: '[?/?] Agent: <name>'
import { test } from "node:test";
import assert from "node:assert/strict";

import { knownProgressStatus, unknownProgressStatus } from "../helpers/progress-status.mjs";
import { runHook } from "../helpers/run-hook.mjs";
import { nonEmptyLines, planEnv, readSoloStatus, soloDir, splitLines } from "../helpers/sandbox.mjs";

const FULL_BLOCK = "█";
const LIGHT_SHADE = "░";

const AGENT_PAYLOAD = { tool_name: "Agent", tool_input: { subagent_type: "test-agent" } };
const quoted = (status) => JSON.stringify(status);

// Writes a plan, runs the hook and returns the solo-status content.
function statusWithPlan(t, checked, unchecked) {
  const dir = soloDir(t);
  runHook(planEnv(dir, checked, unchecked), AGENT_PAYLOAD, dir);
  return readSoloStatus(dir);
}

// --- Known-progress tests (shared status: checked=3, unchecked=4) ---

test("status uses bracket nm format", () => {
  const status = knownProgressStatus();

  assert.ok(status.includes("[3/7]"), `Expected '[3/7]' in solo-status, got: ${quoted(status)}`);
});

test("status contains block characters", () => {
  const status = knownProgressStatus();

  assert.ok(status.includes(FULL_BLOCK), `Expected U+2588 full block character in solo-status, got: ${quoted(status)}`);
  assert.ok(status.includes(LIGHT_SHADE), `Expected U+2591 light shade character in solo-status, got: ${quoted(status)}`);
});

test("status contains percentage", () => {
  const status = knownProgressStatus();

  assert.ok(status.includes("43%"), `Expected '43%' in solo-status, got: ${quoted(status)}`);
});

test("agent name after progress bar", () => {
  const lines = splitLines(knownProgressStatus());

  const barIndex = lines.findIndex((line) => line.trim().startsWith("["));
  assert.notEqual(barIndex, -1, `Expected a '[N/M]' progress bar line, got: ${quoted(lines)}`);
  assert.ok(barIndex + 1 < lines.length, `Expected a line after the progress bar, got: ${quoted(lines)}`);
  assert.ok(lines[barIndex + 1].startsWith("Agent:"), `Expected 'Agent:' after progress bar, got: ${quoted(lines[barIndex + 1])}`);
});

test("percentage matches ratio", () => {
  const status = knownProgressStatus();

  const expected = `${Math.round((3 / 7) * 100)}%`;
  assert.ok(status.includes(expected), `Expected '${expected}' in solo-status for 3/7 progress, got: ${quoted(status)}`);
});

// --- Proportionality test (unique setup: checked=5, unchecked=5) ---

test("bar fills proportionally", (t) => {
  // 5/10 = 50%, so full blocks should equal light shade chars
  const status = statusWithPlan(t, 5, 5);

  const fullCount = status.split(FULL_BLOCK).length - 1;
  const shadeCount = status.split(LIGHT_SHADE).length - 1;
  assert.ok(fullCount > 0, `Expected full block characters in solo-status, got: ${quoted(status)}`);
  assert.ok(shadeCount > 0, `Expected light shade characters in solo-status, got: ${quoted(status)}`);
  assert.equal(fullCount, shadeCount, `Expected equal blocks (${fullCount}) and shade (${shadeCount}) at 50%`);
});

// --- Boundary tests (unique setups: 0% and 100%) ---

test("bar at zero percent", (t) => {
  const status = statusWithPlan(t, 0, 5);

  assert.ok(!status.includes(FULL_BLOCK), `Expected no full block characters at 0%, got: ${quoted(status)}`);
  assert.ok(status.includes(LIGHT_SHADE), `Expected light shade characters at 0%, got: ${quoted(status)}`);
  assert.ok(status.includes("0%"), `Expected '0%' in solo-status at 0%, got: ${quoted(status)}`);
});

test("bar at one hundred percent", (t) => {
  const status = statusWithPlan(t, 5, 0);

  assert.ok(status.includes(FULL_BLOCK), `Expected full block characters at 100%, got: ${quoted(status)}`);
  assert.ok(!status.includes(LIGHT_SHADE), `Expected no light shade characters at 100%, got: ${quoted(status)}`);
  assert.ok(status.includes("100%"), `Expected '100%' in solo-status at 100%, got: ${quoted(status)}`);
});

// --- Unknown-progress tests (shared status: no plan) ---

test("unknown shows question mark notation", () => {
  const status = unknownProgressStatus();

  assert.ok(status.includes("[?/?]"), `Expected '[?/?]' in solo-status when plan unavailable, got: ${quoted(status)}`);
});

test("unknown no bar or percentage", () => {
  const status = unknownProgressStatus();

  assert.ok(!status.includes(FULL_BLOCK), `Expected no full block characters when plan unavailable, got: ${quoted(status)}`);
  assert.ok(!status.includes(LIGHT_SHADE), "Expected no light shade characters when plan unavailable");
  assert.ok(!status.includes("%"), `Expected no percentage value when plan unavailable, got: ${quoted(status)}`);
});

test("unknown agent name on same line", () => {
  const lines = nonEmptyLines(unknownProgressStatus());

  assert.equal(lines.length, 1, `Expected exactly 1 non-empty line when plan unavailable, got: ${quoted(lines)}`);
  assert.ok(lines[0].includes("[?/?]"), `Expected '[?/?]' on the single line, got: ${quoted(lines[0])}`);
  assert.ok(lines[0].includes("Agent:"), `Expected 'Agent:' on the single line, got: ${quoted(lines[0])}`);
});
