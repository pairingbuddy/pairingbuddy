// Scenario: sequence-tasks-loses-step-3. sequence-tasks has no Step 3 (Human Review); the human reviews the plan at a later gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sentencesSaying, sentencesMatching } from "./skill-router.mjs";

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
  const config = readFileSync(new URL("../../contracts/agent-config.yaml", import.meta.url), "utf8");
  const lines = config.split("\n");
  const start = lines.findIndex((line) => line === "  sequence-tasks:");
  assert.ok(start >= 0, "sequence-tasks is missing from agent-config.yaml");
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {2}\S/.test(line));
  const block = (end < 0 ? rest : rest.slice(0, end)).join("\n");
  const configHeadings = [...block.matchAll(/- heading: "([^"]+)"/g)].map((m) => m[1]);

  assert.ok(configHeadings.length > 0, "no section headings found for sequence-tasks in the config");
  assert.ok(
    !configHeadings.some((h) => /^### Step 3: Human Review$/.test(h)),
    `config still lists Step 3: Human Review: ${configHeadings.join(" | ")}`,
  );
  assert.ok(!/workflow_step3_human_review/.test(block), "config still names the Step 3 human review content");
  for (const heading of configHeadings) {
    assert.ok(
      text.split("\n").includes(heading),
      `config heading "${heading}" is not a heading of agents/sequence-tasks.md`,
    );
  }
  const agentSteps = headings.filter((h) => h.startsWith("### Step "));
  const configSteps = configHeadings.filter((h) => h.startsWith("### Step "));
  assert.deepEqual(agentSteps, configSteps, "the agent file's step headings differ from the config");
});

test("sequence-tasks-paths-mode-ambiguity", () => {
  sentencesSaying("a `<paths>` block input is read and the result returned with the pb key", text, /`<paths>`/, /pb_key/);
  sentencesSaying("the result is returned as StructuredOutput", text, /`<paths>`/, /StructuredOutput/);
  sentencesSaying("an unclear type goes to the ambiguity field", text, /unclear/i, /type/i, /`ambiguity`/);
  const sendsToReview = sentencesMatching(text, /unclear/i, /type/i, /Human Review/);
  assert.deepEqual(sendsToReview, [], "an unclear type is still sent to the Human Review gate");
});
