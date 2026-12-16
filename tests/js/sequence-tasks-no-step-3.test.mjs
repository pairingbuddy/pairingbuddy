// Scenario: sequence-tasks-loses-step-3. sequence-tasks has no Step 3 (Human Review); the human reviews the plan at a later gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const agentFile = new URL("../../agents/sequence-tasks.md", import.meta.url);

const text = readFileSync(agentFile, "utf8");
const headings = text.split("\n").filter((line) => line.startsWith("### "));

test("sequence-tasks-md-no-step-3", () => {
  assert.ok(
    !headings.includes("### Step 3: Human Review"),
    `Step 3: Human Review heading is still there: ${headings.join(" | ")}`,
  );
});

test("sequence-tasks-md-no-ask-user-question", () => {
  assert.ok(!text.includes("AskUserQuestion"), "the AskUserQuestion review loop is still there");
});

test("sequence-tasks-md-keeps-step-1-step-2-and-output", () => {
  assert.ok(headings.some((h) => h.startsWith("### Step 1:")), "Step 1 heading is missing");
  assert.ok(headings.some((h) => h.startsWith("### Step 2:")), "Step 2 heading is missing");
  assert.ok(
    headings.some((h) => /^### Step \d+: Output$/.test(h)),
    "the output step heading is missing",
  );
});

test("sequence-tasks-config-no-step-3", () => {
  assert.fail("not implemented: sequence-tasks-config-no-step-3");
});

test("sequence-tasks-paths-mode-ambiguity", () => {
  assert.fail("not implemented: sequence-tasks-paths-mode-ambiguity");
});
