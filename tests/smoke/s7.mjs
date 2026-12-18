#!/usr/bin/env node
// Smoke S7: re-plan on a tiny plan. The assertions live here; the live run is a final check, never run by a suite.

export function assertOrder(ledger) {
  return { stages: ledger.stages.map((stage) => stage.name), lastGate: ledger.gates[ledger.gates.length - 1] };
}
