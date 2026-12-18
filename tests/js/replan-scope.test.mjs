// Scenario: re-plan reads the plan's sections plus only its unchecked tasks, and runs from plan-architecture onward.
// Pure rules over the re-plan input and the planning stage order, plus a structural check of skills/planning/SKILL.md.
import { test } from "node:test";
import assert from "node:assert/strict";

test("replan-input-sections-and-unchecked", async () => {
  const { replanInput } = await import("../../shared-node/replan.mjs");
  const plan = [
    "# Plan",
    "",
    "## Unit A",
    "",
    "- [x] **Task 1: Finished work**",
    "  Done already.",
    "  Files: a.mjs",
    "",
    "- [ ] **Task 2: Open work**",
    "  Still to do.",
    "  Files: b.mjs",
    "",
    "## Unit B",
    "",
    "- [ ] **Task 3: More open work**",
    "  Files: c.mjs",
    "",
  ].join("\n");

  const input = replanInput(plan);

  const sections = JSON.stringify(input.sections);
  const unchecked = JSON.stringify(input.unchecked);
  assert.ok(sections.includes("Unit A") && sections.includes("Unit B"), "the sections carry both unit headings");
  assert.ok(unchecked.includes("Task 2: Open work"), "the first unchecked task is in the input");
  assert.ok(unchecked.includes("Task 3: More open work"), "the second unchecked task is in the input");
  assert.ok(!unchecked.includes("Task 1"), "the checked task is left out of the unchecked tasks");
  assert.ok(!unchecked.includes("Finished work"), "the checked task's text is left out of the unchecked tasks");
});

test("replan-starts-at-plan-architecture", () => {
  assert.fail("not implemented: the re-plan stage order starts at plan-architecture, skips brainstorm-requirements, and keeps the normal order after it");
});

test("replan-skill-describes-new-flow", () => {
  assert.fail("not implemented: skills/planning/SKILL.md re-plan branch says it reads sections plus unchecked tasks, starts at plan-architecture, and rewrites only unchecked tasks");
});
