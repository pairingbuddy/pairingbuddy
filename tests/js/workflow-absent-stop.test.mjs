// An absent Workflow tool stops the orchestrator with a clear message. Titles are the test case ids
// from .pairingbuddy/scenarios.json. Each describe is one scenario.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

describe("workflow-tool-absent", () => {
  test("coding-absent-workflow-stops", () => {
    assert.fail("not implemented: coding skill or /pairingbuddy:code command stops and tells the human the Workflow tool is required when it is absent");
  });

  test("planning-absent-workflow-stops", () => {
    assert.fail("not implemented: planning skill or plan command stops with a message naming the Workflow tool when it is absent");
  });

  test("designing-ux-absent-workflow-stops", () => {
    assert.fail("not implemented: designing-ux skill or design-ux command stops with a message naming the Workflow tool when it is absent");
  });
});
