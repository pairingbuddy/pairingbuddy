// An absent Workflow tool stops the orchestrator with a clear message. Titles are the test case ids
// from .pairingbuddy/scenarios.json. Each describe is one scenario.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CODING_SKILL = `${ROOT}skills/coding/SKILL.md`;
const PLANNING_SKILL = `${ROOT}skills/planning/SKILL.md`;
// One rule line: when the Workflow tool is absent, stop and tell the human it is required.
// The rule is one sentence in this order: the condition, then stop, then tell the human, then the tool is required.
const ABSENT_WORKFLOW_STOP = /If the Workflow tool is absent, stop and tell the human\b[^\n.]*\bthe Workflow tool is required\b/;

function assertStopsWhenWorkflowAbsent(skillPath) {
  const skill = readFileSync(skillPath, "utf8");

  assert.match(skill, ABSENT_WORKFLOW_STOP, `${skillPath} has no rule that stops and tells the human the Workflow tool is required when it is absent`);
}

describe("workflow-tool-absent", () => {
  test("coding-absent-workflow-stops", () => {
    assertStopsWhenWorkflowAbsent(CODING_SKILL);
  });

  test("planning-absent-workflow-stops", () => {
    assertStopsWhenWorkflowAbsent(PLANNING_SKILL);
  });

  test("designing-ux-absent-workflow-stops", () => {
    assert.fail("not implemented: designing-ux skill or design-ux command stops with a message naming the Workflow tool when it is absent");
  });
});
