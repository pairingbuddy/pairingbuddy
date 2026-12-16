// Scenario: gate-tracers-follows. G:tracers is the gate that follows the plan-tracers stage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadStages } from "../../shared-node/stages.mjs";
import { blockingGate, gatesFor } from "../../shared-node/gates.mjs";

const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));
const planType = "plan";
const ledgerWith = (stages) => ({ taskType: planType, stage: { name: "plan-tracers", status: "done", runId: "wf_1", attempt: 1 }, stages: stages.map((name) => ({ name, status: "done" })), gates: {} });

test("after plan-tracers ends the next action is the G:tracers gate", () => {
  const gates = gatesFor(contract, planType);
  const ledger = ledgerWith(["plan-tracers"]);

  const blocking = blockingGate(gates, ledger);

  assert.deepEqual({ name: blocking?.name, stage: blocking?.stage, class: blocking?.class }, { name: "G:tracers", stage: "plan-tracers", class: "continue" });
});

test("G:tracers is not offered while plan-tracers has not ended", () => {
  const gates = gatesFor(contract, planType);
  const ledger = { ...ledgerWith([]), stage: { name: "plan-tracers", status: "running", runId: "wf_1", attempt: 1 } };

  const blocking = blockingGate(gates, ledger);

  assert.notEqual(blocking?.name, "G:tracers");
});
