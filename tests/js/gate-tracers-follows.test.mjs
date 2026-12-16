// Scenario: gate-tracers-follows. G:tracers is the gate that follows the plan-tracers stage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadStages, graphFor, nextStage } from "../../shared-node/stages.mjs";
import { blockingGate, gatesFor } from "../../shared-node/gates.mjs";

const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));
const planType = Object.keys(contract.taskTypes).find((type) => contract.taskTypes[type].nodes.some((node) => node.name === "plan-tracers"));
const ledgerWith = (stages) => ({ taskType: planType, stage: { name: "plan-tracers", status: "done", runId: "wf_1", attempt: 1 }, stages: stages.map((name) => ({ name, status: "done" })), gates: {} });

test("after plan-tracers ends the next action is the G:tracers gate and plan-sequence does not start before it passes", () => {
  assert.ok(planType, "a task type of the contract holds the plan-tracers stage");
  const gates = gatesFor(contract, planType);
  const ledger = ledgerWith(["plan-tracers"]);

  const blocking = blockingGate(gates, ledger);

  assert.deepEqual({ name: blocking?.name, stage: blocking?.stage, class: blocking?.class }, { name: "G:tracers", stage: "plan-tracers", class: "continue" });
  assert.ok(graphFor(contract, planType).stages.includes("plan-sequence"), "plan-sequence is a stage after plan-tracers");
  assert.equal(nextStage(graphFor(contract, planType), ledger), "plan-sequence");
});

test("G:tracers is not offered while plan-tracers has not ended", () => {
  throw new Error("not implemented: gate tracers not before stage");
});
