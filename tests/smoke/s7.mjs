#!/usr/bin/env node
// Smoke S7: re-plan on a tiny plan. The assertions live here; the live run is a final check, never run by a suite.

const EXPECTED_STAGES = ["plan-architecture", "decompose-tracer-bullets", "sequence-tasks", "plan-check", "plan-done"];
const EXPECTED_LAST_GATE = "G:plan-done";

export function assertOrder(ledger) {
  const stages = ledger.stages.map((stage) => stage.name);
  const lastGate = ledger.gates[ledger.gates.length - 1];
  const missing = EXPECTED_STAGES.find((name) => !stages.includes(name));
  if (missing) throw new Error(`S7: stage ${missing} is missing`);
  const outOfOrder = stages.find((name, index) => name !== EXPECTED_STAGES[index]);
  if (outOfOrder) throw new Error(`S7: stage ${outOfOrder} is out of order`);
  if (lastGate !== EXPECTED_LAST_GATE) throw new Error(`S7: last gate is ${lastGate}, expected ${EXPECTED_LAST_GATE}`);
  return { stages, lastGate };
}

function checkedBlocks(plan) {
  return plan.split(/\n(?=- \[[ x]\] )/).filter((block) => block.startsWith("- [x] "));
}

export function assertCheckedBytes(before, after) {
  for (const block of checkedBlocks(before)) {
    if (after.includes(block)) continue;
    const title = block.match(/\*\*(Task \d+)/)?.[1] ?? block.split("\n")[0];
    throw new Error(`S7: checked ${title} changed in the re-plan`);
  }
}

export const S7_BUDGET_USD = 6;

export function parseOptions(argv) {
  const at = argv.indexOf("--budget-usd");
  const requested = at === -1 ? S7_BUDGET_USD : Number(argv[at + 1]);
  const usable = Number.isFinite(requested) && requested > 0;
  return { budgetUsd: usable ? Math.min(requested, S7_BUDGET_USD) : S7_BUDGET_USD };
}

export function assertWithinCap(costUsd) {
  if (costUsd > S7_BUDGET_USD) throw new Error(`S7: run cost $${costUsd} is over the $${S7_BUDGET_USD} cap`);
}
