// Scenario: sequence-tasks-fix-mode. sequence-tasks can run as the fixer on a plan it wrote, within the plan-sequence contract.
import { test } from "node:test";
import assert from "node:assert/strict";

test("sequence-tasks-doc-describes-fix-inputs", () => {
  assert.fail("not implemented: agents/sequence-tasks.md states that in a fix it reads the findings and the latest kept sequence result, changes only what the findings name, and returns the same plan-sequence result schema");
});

test("plan-sequence-fix-given-plan-path-and-before-artifact", () => {
  assert.fail("not implemented: the fix prompt names the plan path in its instruction and carries the latest kept sequence_result artifact path among its inputs");
});
