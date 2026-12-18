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

test("edge-2-plan-stage-reaches-plan-done-and-records-plan-go", async () => {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { loadStages } = await import("../../shared-node/stages.mjs");
  const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));
  const nodeNames = contract.taskTypes.plan.nodes.map((node) => node.name);

  let stage;
  try {
    stage = await readFile(new URL("../../workflows-src/stages/plan.mjs", import.meta.url), "utf8");
  } catch {
    assert.fail("a plan stage exists at workflows-src/stages/plan.mjs");
  }

  let from = 0;
  for (const name of nodeNames) {
    const at = stage.indexOf(name, from);
    assert.ok(at >= from, `the plan stage runs the node ${name}, in the contract's order`);
    from = at;
  }
  assert.ok(stage.includes("G:plan-done"), "the plan stage reaches G:plan-done");
  assert.ok(stage.includes("planGo"), "the plan stage records the human's answer as ledger.planGo");
  assert.ok(stage.includes("go plan and then execute"), "planGo is recorded from the explicit 'go plan and then execute' answer");
});

test("edge-3-s7-smoke-entry-runs-tiny-plan-within-cap", async () => {
  const { readFile } = await import("node:fs/promises");
  const s7 = await import("../smoke/s7.mjs").catch(() => null);
  const claudeRun = await import("../smoke/claude-run.mjs").catch(() => null);
  assert.ok(s7 && claudeRun, "tests/smoke/s7.mjs and tests/smoke/claude-run.mjs load");
  const entry = await readFile(new URL("../smoke/s7.mjs", import.meta.url), "utf8");
  const plan = s7.SAMPLE_PLAN;

  const cap = s7.parseOptions([]).budgetUsd;
  const command = claudeRun.claudeCommand("/pairingbuddy:plan", cap);

  assert.equal(command[command.indexOf("--max-budget-usd") + 1], "6", "the smoke entry runs claude with --max-budget-usd 6");
  assert.match(plan, /^- \[x\] \*\*Task 1/m, "the tiny plan fixture has a checked task");
  assert.match(plan, /^- \[ \] \*\*Task 2/m, "the tiny plan fixture has an unchecked task");
  assert.ok(entry.includes("runClaude(") && entry.includes("readLedgerOrNull(repo)"), "the entry runs claude and reads the ledger it leaves");
  for (const check of ["assertOrder(", "assertCheckedBytes(", "assertWithinCap("]) {
    assert.ok(entry.includes(`${check}ledgerOfSnapshots`) || entry.includes(`${check}SAMPLE_PLAN`) || entry.includes(`${check}Number(budget.spent`), `the live run calls ${check}`);
  }
  assert.ok(entry.includes("budget.spent"), "the entry reads the run's cost");
});

test("edge-4-real-replan-flow-reads-sections-and-merges", async () => {
  const { readFile } = await import("node:fs/promises");
  let stage;
  try {
    stage = await readFile(new URL("../../workflows-src/stages/plan.mjs", import.meta.url), "utf8");
  } catch {
    assert.fail("a plan stage exists at workflows-src/stages/plan.mjs");
  }

  assert.ok(stage.includes("pb-inline-module shared-node/replan.mjs"), "the plan stage inlines the re-plan helpers");
  assert.ok(stage.includes("replanInput("), "the real re-plan flow reads the sections plus unchecked tasks with replanInput");
  assert.ok(stage.includes("replanStages("), "the real re-plan flow runs the stages from replanStages");
  assert.ok(stage.includes("mergeReplan("), "the real re-plan flow rewrites only unchecked tasks with mergeReplan");
});

test("edge-5-plan-go-recorded-only-from-human-answer", () => {
  throw new Error("not implemented: the ledger records planGo as {source: 'human', answer: 'go plan and then execute'} on the human's explicit answer, and a planGo with source 'human' that did not come from that answer is not honoured");
});
