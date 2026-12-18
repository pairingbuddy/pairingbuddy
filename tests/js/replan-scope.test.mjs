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

test("replan-starts-at-plan-architecture", async () => {
  const { planStages, replanStages } = await import("../../shared-node/replan.mjs");

  const normal = planStages();
  const replan = replanStages();

  assert.equal(replan[0], "plan-architecture", "the re-plan starts at plan-architecture");
  assert.ok(!replan.includes("brainstorm-requirements"), "the re-plan does not run brainstorm-requirements");
  assert.ok(normal.includes("brainstorm-requirements"), "the normal order does run brainstorm-requirements");
  assert.deepEqual(
    replan,
    normal.slice(normal.indexOf("plan-architecture")),
    "the stages after plan-architecture keep the normal order",
  );
  assert.ok(replan.length > 1, "later planning stages follow plan-architecture");
});

test("replan-skill-describes-new-flow", () => {
  assert.fail("not implemented: skills/planning/SKILL.md re-plan branch says it reads sections plus unchecked tasks, starts at plan-architecture, and rewrites only unchecked tasks");
});
