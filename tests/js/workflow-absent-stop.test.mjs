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
const ABSENT_WORKFLOW_STOP = /^[^\n]*Workflow tool is absent[^\n]*\bstop\b[^\n]*\btell the human\b[^\n]*Workflow tool is required[^\n]*$/im;

describe("workflow-tool-absent", () => {
  test("coding-absent-workflow-stops", () => {
    const skill = readFileSync(CODING_SKILL, "utf8");

    assert.match(skill, ABSENT_WORKFLOW_STOP, "skills/coding/SKILL.md has no rule that stops and tells the human the Workflow tool is required when it is absent");
  });

  test("planning-absent-workflow-stops", () => {
    const skill = readFileSync(PLANNING_SKILL, "utf8");

    assert.match(skill, ABSENT_WORKFLOW_STOP, "skills/planning/SKILL.md has no rule that stops and tells the human the Workflow tool is required when it is absent");
  });

  test("designing-ux-absent-workflow-stops", () => {
    assert.fail("not implemented: designing-ux skill or design-ux command stops with a message naming the Workflow tool when it is absent");
  });
});
