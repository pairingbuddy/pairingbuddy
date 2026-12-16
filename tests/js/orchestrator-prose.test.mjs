// Orchestrator skills are prose only: no python fences, no TaskCreate hydration, and the stage loop,
// report and gate stay as prose. Titles are the test case ids from .pairingbuddy/scenarios.json.
// Each describe is one scenario.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

describe("no-pseudocode-fences", () => {
  test("no-python-fence-in-orchestrators", () => {
    assert.fail("not implemented: skills/coding, planning and designing-ux SKILL.md contain no ```python fence");
  });

  test("no-taskcreate-hydration", () => {
    assert.fail("not implemented: no orchestrator skill mentions TaskCreate or task hydration");
  });

  test("how-to-execute-no-pseudocode-wording", () => {
    assert.fail("not implemented: the How to Execute This Workflow sections no longer call the Workflow section Python pseudocode");
  });
});

describe("prose-keeps-stage-loop", () => {
  test("coding-stage-loop-prose", () => {
    assert.fail("not implemented: coding SKILL.md names the stage loop: pb status --action, start the named stage with the Workflow tool, wait, run it again");
  });

  test("coding-keeps-report-and-gate", () => {
    assert.fail("not implemented: coding SKILL.md describes the report and the human gate handling");
  });

  test("planning-designing-keep-gates", () => {
    assert.fail("not implemented: planning and designing-ux SKILL.md keep their Human Checkpoints / Orchestrator Behavior sections and agent order");
  });
});
