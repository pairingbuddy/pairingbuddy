// Tests for solo-progress.mjs formatStatus function and ANSI formatting.
//
// Scenarios covered:
// - task-list-at-top: completed/current/pending tasks with symbols at top
// - markdown-stripping: **bold**, *italic*, `backtick` markdown removed
// - blank-line-between-task-list-and-bar: empty line separates task list from [N/M] bar
// - description-indented-no-label: description indented under agent, no "Task:" label
// - plan-line-removed: "Plan:" label removed, plan integrated into task list
// - unknown-progress-format: [?/?] format with task symbols when no plan
// - progress-bar-line-position: [N/M] line placement and structure
// - ansi-formatting: ANSI color codes for progress bar, agent name, absent when not TTY
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { runHook } from "../helpers/run-hook.mjs";
import { planEnv, readSoloStatus, soloDir, splitLines } from "../helpers/sandbox.mjs";

const AGENT_PAYLOAD = { tool_name: "Agent", tool_input: { subagent_type: "test-agent" } };
const SOLO = { PAIRINGBUDDY_SOLO: "true" };
const ANSI = /\x1b\[[0-9;]*m/g;

const agentPayload = (description) => ({
  tool_name: "Agent",
  tool_input: { subagent_type: "test-agent", description },
});

// The solo-status the hook writes for a plan with the given counts.
function statusWithPlan(t, checked, unchecked, { payload = AGENT_PAYLOAD, env = {} } = {}) {
  const dir = soloDir(t);
  runHook(planEnv(dir, checked, unchecked, env), payload, dir);
  return readSoloStatus(dir);
}

// The solo-status the hook writes for a plan file with exactly this text.
function statusWithPlanText(t, planText) {
  const dir = soloDir(t);
  const planFile = join(dir, "plan.md");
  writeFileSync(planFile, planText);
  runHook({ ...SOLO, PAIRINGBUDDY_PLAN_PATH: planFile }, AGENT_PAYLOAD, dir);
  return readSoloStatus(dir);
}

// The solo-status the hook writes when no plan is available.
function statusWithoutPlan(t, { payload = AGENT_PAYLOAD, env = {} } = {}) {
  const dir = soloDir(t);
  runHook({ ...SOLO, ...env }, payload, dir);
  return readSoloStatus(dir);
}

describe("task list at top", () => {
  test("completed tasks show checkmark", (t) => {
    const status = statusWithPlan(t, 2, 2);

    assert.ok(status.includes("✓ Completed task 1"), `Expected checkmark for completed task, got: ${JSON.stringify(status)}`);
    assert.ok(status.includes("✓ Completed task 2"), `Expected checkmark for completed task 2, got: ${JSON.stringify(status)}`);
  });

  test("current task shows arrow", (t) => {
    const status = statusWithPlan(t, 1, 3);

    assert.ok(status.includes("→ Incomplete task 1"), `Expected arrow for first unchecked task, got: ${JSON.stringify(status)}`);
  });

  test("pending tasks show circle", (t) => {
    const status = statusWithPlan(t, 1, 3);

    assert.ok(status.includes("○ Incomplete task 2"), `Expected circle for pending task 2, got: ${JSON.stringify(status)}`);
    assert.ok(status.includes("○ Incomplete task 3"), `Expected circle for pending task 3, got: ${JSON.stringify(status)}`);
  });

  test("task list order matches plan", (t) => {
    const status = statusWithPlan(t, 2, 2);

    const lines = splitLines(status);
    const at = (text) => lines.findIndex((line) => line.includes(text));
    const [checkmark1, checkmark2, arrow, circle] = [
      at("✓ Completed task 1"),
      at("✓ Completed task 2"),
      at("→ Incomplete task 1"),
      at("○ Incomplete task 2"),
    ];
    assert.ok(checkmark1 >= 0, `Expected the first completed task in: ${JSON.stringify(lines)}`);
    assert.ok(
      checkmark1 < checkmark2 && checkmark2 < arrow && arrow < circle,
      `Expected tasks in plan order, got lines: ${JSON.stringify(lines)}`,
    );
  });

  test("task list absent when no plan", (t) => {
    const status = statusWithoutPlan(t);

    assert.ok(!status.includes("✓"), `Expected no checkmark when no plan, got: ${JSON.stringify(status)}`);
    assert.ok(!status.includes("→"), `Expected no arrow when no plan, got: ${JSON.stringify(status)}`);
    assert.ok(!status.includes("○"), `Expected no circle when no plan, got: ${JSON.stringify(status)}`);
  });
});

describe("markdown stripping", () => {
  test("bold markdown stripped", (t) => {
    const status = statusWithPlanText(t, "# Plan\n\n- [x] **Bold task** description\n- [ ] Next task\n");

    assert.ok(!status.includes("**"), `Expected bold markdown stripped, got: ${JSON.stringify(status)}`);
    assert.ok(status.includes("Bold task"), `Expected task text to appear without stars, got: ${JSON.stringify(status)}`);
  });

  test("italic markdown stripped", (t) => {
    const status = statusWithPlanText(t, "# Plan\n\n- [x] *Italic task* description\n- [ ] Next task\n");

    assert.ok(!/\*[^*\n]+\*/.test(status), `Expected italic markdown stripped, got: ${JSON.stringify(status)}`);
    assert.ok(status.includes("Italic task"), `Expected task text to appear without stars, got: ${JSON.stringify(status)}`);
  });

  test("backtick markdown stripped", (t) => {
    const status = statusWithPlanText(t, "# Plan\n\n- [x] Use `code_function` here\n- [ ] Next task\n");

    assert.ok(!status.includes("`"), `Expected backtick markdown stripped, got: ${JSON.stringify(status)}`);
    assert.ok(status.includes("code_function"), `Expected task text to appear without backticks, got: ${JSON.stringify(status)}`);
  });

  test("plain text unchanged", (t) => {
    const status = statusWithPlanText(t, "# Plan\n\n- [x] Plain text task\n- [ ] Another plain task\n");

    assert.ok(status.includes("Plain text task"), `Expected plain text to pass through, got: ${JSON.stringify(status)}`);
    assert.ok(status.includes("Another plain task"), `Expected plain text task 2 to pass through, got: ${JSON.stringify(status)}`);
  });
});

describe("blank line between task list and bar", () => {
  test("blank line separates tasks from bar", (t) => {
    const status = statusWithPlan(t, 2, 2);

    const lines = splitLines(status);
    const barLineIdx = lines.findIndex((line) => /^\[[\d?]+\/[\d?]+\]/.test(line));
    assert.ok(barLineIdx > 0, "Bar line should be found and not be the first line");
    assert.equal(
      lines[barLineIdx - 1],
      "",
      `Expected blank line before bar, got ${JSON.stringify(lines[barLineIdx - 1])} in: ${JSON.stringify(lines)}`,
    );
  });
});

describe("description indented, no label", () => {
  test("description indented under agent", (t) => {
    const status = statusWithPlan(t, 1, 2, { payload: agentPayload("Do the thing") });

    assert.ok(/^ {2,}Do the thing/m.test(status), `Expected indented description, got: ${JSON.stringify(status)}`);
  });

  test("no task label in status", (t) => {
    const status = statusWithPlan(t, 1, 2, { payload: agentPayload("Do the thing") });

    assert.ok(!status.includes("Task:"), `Expected no 'Task:' label in status, got: ${JSON.stringify(status)}`);
  });

  test("description absent when missing", (t) => {
    const status = statusWithPlan(t, 1, 2);

    const taskSymbols = ["✓", "→", "○"];
    const unexpected = splitLines(status).filter((line) => {
      const raw = line.replace(ANSI, "");
      return raw.startsWith("  ") && !taskSymbols.some((symbol) => raw.includes(symbol));
    });
    assert.deepEqual(unexpected, [], `Unexpected indented line (no description expected): ${JSON.stringify(unexpected)}`);
  });

  test("description indented in unknown format", (t) => {
    const status = statusWithoutPlan(t, { payload: agentPayload("Unknown task") });

    assert.ok(/^ {2,}Unknown task/m.test(status), `Expected indented description in unknown format, got: ${JSON.stringify(status)}`);
  });
});

describe("plan line removed", () => {
  test("no plan label in known progress", (t) => {
    const status = statusWithPlan(t, 2, 2);

    assert.ok(!status.includes("Plan:"), `Expected no 'Plan:' label in status, got: ${JSON.stringify(status)}`);
  });

  test("no plan label in unknown progress", (t) => {
    const status = statusWithoutPlan(t);

    assert.ok(!status.includes("Plan:"), `Expected no 'Plan:' label in unknown-progress status, got: ${JSON.stringify(status)}`);
  });
});

describe("unknown progress format", () => {
  test("unknown progress first line", (t) => {
    const status = statusWithoutPlan(t);

    const firstLine = splitLines(status)[0];
    assert.ok(/^\[\?\/\?\] Agent: test-agent/.test(firstLine), `Expected '[?/?] Agent: test-agent' as first line, got: ${JSON.stringify(firstLine)}`);
  });

  test("unknown progress no task symbols", (t) => {
    const status = statusWithoutPlan(t);

    assert.ok(!status.includes("✓"), `Expected no checkmark in unknown progress, got: ${JSON.stringify(status)}`);
    assert.ok(!status.includes("→"), `Expected no arrow in unknown progress, got: ${JSON.stringify(status)}`);
    assert.ok(!status.includes("○"), `Expected no circle in unknown progress, got: ${JSON.stringify(status)}`);
  });

  test("unknown progress description on second line", (t) => {
    const status = statusWithoutPlan(t, { payload: agentPayload("My task desc") });

    const lines = splitLines(status);
    assert.ok(lines.length >= 2, `Expected at least 2 lines, got: ${JSON.stringify(lines)}`);
    assert.ok(/^ {2,}My task desc/.test(lines[1]), `Expected indented description on second line, got: ${JSON.stringify(lines[1])}`);
  });
});

describe("progress bar line position", () => {
  test("bar after task list", (t) => {
    const status = statusWithPlan(t, 2, 2);

    const barLineIdx = splitLines(status).findIndex((line) => /^\[\d+\/\d+\]/.test(line));
    assert.notEqual(barLineIdx, -1, `Expected [N/M] line in status, got: ${JSON.stringify(status)}`);
    assert.ok(barLineIdx > 0, `Expected [N/M] bar after task list, got index ${barLineIdx}`);
  });

  test("agent after bar", (t) => {
    const status = statusWithPlan(t, 2, 2);

    const lines = splitLines(status);
    const barLineIdx = lines.findIndex((line) => /^\[\d+\/\d+\]/.test(line));
    assert.notEqual(barLineIdx, -1, `Expected [N/M] line in status, got: ${JSON.stringify(status)}`);
    assert.ok(barLineIdx + 1 < lines.length, "Expected Agent: line after bar line");
    assert.ok(lines[barLineIdx + 1].startsWith("Agent:"), `Expected 'Agent:' immediately after bar line, got: ${JSON.stringify(lines[barLineIdx + 1])}`);
  });
});

describe("ANSI formatting in status", () => {
  const colored = { FORCE_COLOR: "1" };

  test("progress bar filled uses green ansi", (t) => {
    const status = statusWithPlan(t, 3, 4, { env: colored });

    assert.ok(/\x1b\[(?:0;)?32m.*█/s.test(status), `Expected green ANSI code before filled block character, got: ${JSON.stringify(status)}`);
  });

  test("progress bar empty uses dark gray ansi", (t) => {
    const status = statusWithPlan(t, 3, 4, { env: colored });

    assert.ok(/\x1b\[90m.*░/s.test(status), `Expected dark gray ANSI code (ESC[90m) before empty block character, got: ${JSON.stringify(status)}`);
  });

  test("agent name has cyan ansi", (t) => {
    const payload = { tool_name: "Agent", tool_input: { subagent_type: "color-test-agent" } };

    const status = statusWithPlan(t, 3, 4, { payload, env: colored });

    assert.ok(/\x1b\[(?:0;)?36m.*color-test-agent/s.test(status), `Expected cyan ANSI code (ESC[36m) before agent name, got: ${JSON.stringify(status)}`);
  });

  test("ansi codes absent when not tty", (t) => {
    // FORCE_COLOR is left out of the hook's environment, whatever the test runner set.
    const status = statusWithPlan(t, 3, 4, { env: { FORCE_COLOR: undefined } });

    assert.ok(!/\x1b\[/.test(status), `Expected no ANSI escape codes in non-TTY output, got: ${JSON.stringify(status)}`);
  });
});
