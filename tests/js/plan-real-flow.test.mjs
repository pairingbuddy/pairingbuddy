// Scenario: the real plan flow (re-plan, G:plan-done, S7) is wired through the production helpers, not only the pure rules.
// Placeholders: each fails with a not-implemented message until its implementation and assertions land.
import { test } from "node:test";
import assert from "node:assert/strict";

test("edge-1-replan-path-calls-merge-helpers", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../../skills/planning/SKILL.md", import.meta.url), "utf8");
  const start = skill.indexOf('elif choice == "re-plan":');
  const end = skill.indexOf("# else: fall through to fresh plan");
  assert.ok(start >= 0 && end > start, "the re-plan branch is in the planning skill workflow");
  const branch = skill.slice(start, end);

  for (const helper of ["replanInput", "replanStages", "mergeReplan"]) {
    assert.ok(branch.includes(helper), `the re-plan branch calls ${helper}`);
  }
});

test("edge-2-plan-stage-reaches-plan-done-and-records-plan-go", () => {
  throw new Error("not implemented: a plan stage runs the plan nodes, reaches G:plan-done, and records the human's 'go plan and then execute' answer as ledger.planGo so the gate is skipped only then");
});

test("edge-3-s7-smoke-entry-runs-tiny-plan-within-cap", () => {
  throw new Error("not implemented: S7 has a runnable smoke entry with a tiny plan fixture that runs claude with --max-budget-usd 6, reads the ledger and cost, and asserts stage order, gate order, checked-task bytes and the cost cap");
});

test("edge-4-real-replan-flow-reads-sections-and-merges", () => {
  throw new Error("not implemented: the real re-plan flow calls replanInput to read the sections plus unchecked tasks and mergeReplan to rewrite only unchecked tasks, outside unit tests");
});

test("edge-5-plan-go-recorded-only-from-human-answer", () => {
  throw new Error("not implemented: the ledger records planGo as {source: 'human', answer: 'go plan and then execute'} on the human's explicit answer, and a planGo with source 'human' that did not come from that answer is not honoured");
});
