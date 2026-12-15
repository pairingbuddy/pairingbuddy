// Scenario: solidify-architecture-no-step-3. The first test is real; the other two are placeholders, RED until written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const notImplemented = (name) => assert.fail(`not implemented: ${name}`);

const AGENT = fileURLToPath(new URL("../../agents/solidify-architecture.md", import.meta.url));

test("solidify-architecture-no-step-3-heading", () => {
  const agent = readFileSync(AGENT, "utf8");

  const step3Headings = agent.split("\n").filter((line) => /^#{1,6}\s+Step 3\b/.test(line));

  const askHumanLeftovers = agent
    .split("\n")
    .filter((line) => /After approval|steps below say to ask the human/i.test(line));

  assert.deepEqual(step3Headings, [], "agents/solidify-architecture.md must not have a Step 3 heading");
  assert.deepEqual(
    askHumanLeftovers,
    [],
    "agents/solidify-architecture.md must not keep wording that waits on a human approval step",
  );
});

test("solidify-architecture-no-askuserquestion-loop", () => {
  const agent = readFileSync(AGENT, "utf8");

  const mentions = agent.split("\n").filter((line) => /AskUserQuestion/i.test(line));

  assert.deepEqual(mentions, [], "agents/solidify-architecture.md must not run an AskUserQuestion review loop");
});

test("solidify-architecture-keeps-other-sections", () => {
  const agent = readFileSync(AGENT, "utf8");
  const headings = agent.split("\n").filter((line) => /^#{1,6}\s/.test(line));
  const kept = [
    /^## Purpose$/,
    /^## Input$/,
    /^## Instructions$/,
    /^### Step 1: Read Inputs$/,
    /^### Step 2: Main Work$/,
    /^### Step \d+: Output$/,
    /^### File Creation Restrictions$/,
    /^## Output$/,
  ];

  const missing = kept.filter((pattern) => !headings.some((heading) => pattern.test(heading)));

  assert.deepEqual(
    missing.map(String),
    [],
    "agents/solidify-architecture.md must keep its other sections when Step 3 goes",
  );
});
