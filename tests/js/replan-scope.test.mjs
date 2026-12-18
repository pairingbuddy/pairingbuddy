// Scenario: re-plan reads the plan's sections plus only its unchecked tasks, and runs from plan-architecture onward.
// Pure rules over the re-plan input and the planning stage order, plus a structural check of skills/planning/SKILL.md.
import { test } from "node:test";
import assert from "node:assert/strict";

test("replan-input-sections-and-unchecked", () => {
  assert.fail("not implemented: the re-plan input builder returns the plan's section text plus only its unchecked tasks");
});

test("replan-starts-at-plan-architecture", () => {
  assert.fail("not implemented: the re-plan stage order starts at plan-architecture, skips brainstorm-requirements, and keeps the normal order after it");
});

test("replan-skill-describes-new-flow", () => {
  assert.fail("not implemented: skills/planning/SKILL.md re-plan branch says it reads sections plus unchecked tasks, starts at plan-architecture, and rewrites only unchecked tasks");
});
