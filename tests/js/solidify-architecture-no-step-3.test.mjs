// Scenario: solidify-architecture-no-step-3. Placeholders, RED until agents/solidify-architecture.md drops its human review step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const notImplemented = (name) => assert.fail(`not implemented: ${name}`);

const AGENT = fileURLToPath(new URL("../../agents/solidify-architecture.md", import.meta.url));

test("solidify-architecture-no-step-3-heading", () => {
  const agent = readFileSync(AGENT, "utf8");

  const step3Headings = agent.split("\n").filter((line) => /^#{1,6}\s+Step 3\b/.test(line));

  assert.deepEqual(step3Headings, [], "agents/solidify-architecture.md must not have a Step 3 heading");
});

test("solidify-architecture-no-askuserquestion-loop", () => {
  notImplemented("solidify-architecture-no-askuserquestion-loop");
});

test("solidify-architecture-keeps-other-sections", () => {
  notImplemented("solidify-architecture-keeps-other-sections");
});
