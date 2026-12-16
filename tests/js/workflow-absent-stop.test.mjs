// An absent Workflow tool stops the orchestrator with a clear message. Titles are the test case ids
// from .pairingbuddy/scenarios.json. Each describe is one scenario.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ABSENT_RULE = /^[^\n]*Workflow tool[^\n]*\b(absent|missing|not available|unavailable)\b[^\n]*$/im;

describe("workflow-tool-absent", () => {
  test("coding-absent-workflow-stops", () => {
    const files = ["skills/coding/SKILL.md", "commands/code.md"];
    const rules = files.map((file) => readFileSync(`${ROOT}${file}`, "utf8").match(ABSENT_RULE)?.[0]).filter(Boolean);

    assert.ok(rules.length > 0, "neither skills/coding/SKILL.md nor commands/code.md has a rule for an absent Workflow tool");
    assert.ok(
      rules.some((rule) => /\bstop/i.test(rule) && /\b(tell|message|say)/i.test(rule) && /required|needs?\b/i.test(rule)),
      "the absent Workflow tool rule does not stop and tell the human the Workflow tool is required",
    );
  });

  test("planning-absent-workflow-stops", () => {
    assert.fail("not implemented: planning skill or plan command stops with a message naming the Workflow tool when it is absent");
  });

  test("designing-ux-absent-workflow-stops", () => {
    assert.fail("not implemented: designing-ux skill or design-ux command stops with a message naming the Workflow tool when it is absent");
  });
});
