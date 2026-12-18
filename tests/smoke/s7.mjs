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
