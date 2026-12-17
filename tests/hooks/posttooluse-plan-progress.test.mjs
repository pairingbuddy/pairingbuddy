// Tests for PostToolUse hook plan progress tracking functionality.
//
// Scenarios covered:
// - plan-path-discovery: The hook resolves the plan file path using PAIRINGBUDDY_PLAN_PATH or falls back to
//   plan-config.json
// - checkbox-parsing: The hook counts completed and incomplete checkboxes in the plan markdown file
// - plan-file-missing: The hook falls back gracefully when the resolved plan file path does not exist
// - solo-status-output: The hook writes correct progress information to the solo-status file
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { planMarkdown } from "../helpers/progress-status.mjs";
import { runHook } from "../helpers/run-hook.mjs";
import { pbFile, planEnv, readSoloStatus, soloDir } from "../helpers/sandbox.mjs";

const AGENT_PAYLOAD = { tool_name: "Agent", tool_input: { subagent_type: "test-agent" } };
const SOLO = { PAIRINGBUDDY_SOLO: "true" };

const quoted = (status) => JSON.stringify(status);

test("plan path from env var", (t) => {
  const dir = soloDir(t);
  const planFile = join(dir, "my-plan.md");
  writeFileSync(planFile, planMarkdown(3, 4));

  runHook({ ...SOLO, PAIRINGBUDDY_PLAN_PATH: planFile }, AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  assert.ok(/\d+\/\d+/.test(status), `Expected N/M progress pattern in solo-status (plan path was resolved), got: ${quoted(status)}`);
});

test("plan path from plan config", (t) => {
  const dir = soloDir(t);
  mkdirSync(pbFile(dir, "plan"));
  const planFile = join(dir, "docs", "plan.md");
  mkdirSync(join(dir, "docs"));
  writeFileSync(planFile, planMarkdown(2, 5));
  writeFileSync(pbFile(dir, "plan", "plan-config.json"), JSON.stringify({ output_path: planFile }));

  runHook(SOLO, AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  assert.ok(/\d+\/\d+/.test(status), `Expected N/M progress pattern in solo-status, got: ${quoted(status)}`);
});

test("plan path fallback missing config", (t) => {
  const dir = soloDir(t);

  runHook(SOLO, AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  assert.ok(status.includes("[?/?]"), `Expected '[?/?]' placeholder in solo-status, got: ${quoted(status)}`);
});

test("plan path fallback missing output path", (t) => {
  const dir = soloDir(t);
  mkdirSync(pbFile(dir, "plan"));
  writeFileSync(pbFile(dir, "plan", "plan-config.json"), JSON.stringify({ title: "My Plan" }));

  runHook(SOLO, AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  assert.ok(status.includes("[?/?]"), `Expected '[?/?]' placeholder in solo-status, got: ${quoted(status)}`);
});

test("count incomplete checkboxes", (t) => {
  const dir = soloDir(t);

  runHook(planEnv(dir, 2, 5), AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  assert.ok(status.includes("[2/7]"), `Expected '[2/7]' in solo-status (2 completed, 5 incomplete), got: ${quoted(status)}`);
});

test("total is sum of completed and incomplete", (t) => {
  const dir = soloDir(t);

  runHook(planEnv(dir, 3, 4), AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  const match = status.match(/(\d+)\/(\d+)/);
  assert.notEqual(match, null, `Expected 'N/M' pattern in solo-status, got: ${quoted(status)}`);
  assert.equal(Number(match[2]), 7, `Expected total 7 (status: ${quoted(status)})`);
});

test("plan file with no checkboxes", (t) => {
  const dir = soloDir(t);
  const planFile = join(dir, "plan.md");
  writeFileSync(planFile, "# Plan\n\nSome introductory text with no tasks yet.\n\n## Notes\n\nMore text here.\n");

  runHook({ ...SOLO, PAIRINGBUDDY_PLAN_PATH: planFile }, AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  assert.ok(status.includes("0/0") || status.includes("[?/?]"), `Expected '0/0' or '[?/?]' fallback placeholder in solo-status, got: ${quoted(status)}`);
});

test("missing plan file yields null progress", (t) => {
  const dir = soloDir(t);

  runHook({ ...SOLO, PAIRINGBUDDY_PLAN_PATH: join(dir, "does-not-exist.md") }, AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  assert.ok(status.includes("[?/?]"), `Expected '[?/?]' fallback in solo-status, got: ${quoted(status)}`);
  assert.ok(!/\d+\/\d+/.test(status), `Expected no N/M pattern in solo-status when file is missing, got: ${quoted(status)}`);
});

test("status includes progress counts when plan found", (t) => {
  const dir = soloDir(t);

  runHook(planEnv(dir, 3, 4), AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  assert.ok(status.includes("Agent:"), `Expected 'Agent:' line in solo-status, got: ${quoted(status)}`);
  assert.ok(status.includes("[3/7]"), `Expected '[3/7]' in solo-status, got: ${quoted(status)}`);
});

test("status indicates unknown progress when plan unavailable", (t) => {
  const dir = soloDir(t);

  runHook(SOLO, AGENT_PAYLOAD, dir);

  const status = readSoloStatus(dir);
  assert.ok(status.includes("[?/?]"), `Expected '[?/?]' in solo-status, got: ${quoted(status)}`);
  assert.ok(!/\d+\/\d+/.test(status), `Expected no N/M pattern in solo-status when plan is unavailable, got: ${quoted(status)}`);
});
