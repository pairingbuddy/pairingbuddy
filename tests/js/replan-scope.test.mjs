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

test("replan-skill-describes-new-flow", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../../skills/planning/SKILL.md", import.meta.url), "utf8");
  const start = skill.indexOf('elif choice == "re-plan"');
  const end = skill.indexOf("# else: fall through", start);
  assert.ok(start >= 0 && end > start, "the re-plan branch is in the skill");

  const branch = skill.slice(start, end).toLowerCase();

  assert.ok(branch.includes("sections"), "the re-plan branch says it reads the sections");
  assert.ok(branch.includes("unchecked tasks"), "the re-plan branch says it reads the unchecked tasks");
  assert.ok(branch.includes("plan-architecture"), "the re-plan branch says it starts at plan-architecture");
  assert.ok(
    /(only|just)[^\n]*unchecked|unchecked[^\n]*only/.test(branch),
    "the re-plan branch says it rewrites only unchecked tasks",
  );
});

test("replan-skill-opens-plan-run-before-plan-agents", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../../skills/planning/SKILL.md", import.meta.url), "utf8");
  const start = skill.indexOf('elif choice == "re-plan"');
  const end = skill.indexOf("# else: fall through", start);
  const code = skill
    .slice(start, end)
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");

  assert.ok(
    code.includes("_open_plan_run(plan_id, replan=True"),
    "the re-plan branch opens the plan run with the re-plan stages",
  );
  for (const call of ["solidify_architecture(", "decompose_tracer_bullets(", "sequence_tasks(", "mergeReplan(", "replanInput("]) {
    assert.ok(!code.includes(call), `the re-plan branch does not call ${call} itself: the plan stage does it once`);
  }
  const planRun = skill.slice(skill.indexOf("### Plan Run"));
  assert.ok(
    /re-plan[^\n]*before any plan agent runs/.test(planRun),
    "the Plan Run section says a re-plan opens the run before any plan agent runs",
  );
  assert.ok(
    /Every start of the plan stage[^\n]*new plan[^\n]*re-plan[^\n]*`planId`/.test(planRun),
    "the Plan Run section says every start of the plan stage, new plan or re-plan, passes planId",
  );
});
