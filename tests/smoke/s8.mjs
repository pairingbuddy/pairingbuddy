// Pure assertion helpers for the S8 smoke: many design explorations, one pipeline each.

import { parseArgs } from "node:util";

import { REPO_ROOT, clampBudget } from "./claude-run.mjs";

export const S8_BUDGET_USD = 6;

const PIPELINE_STAGES = ["design-domain", "design-build", "design-gallery"];

export function parseOptions(argv) {
  const { values } = parseArgs({ args: argv, options: { "budget-usd": { type: "string" }, "record-dir": { type: "string" }, "plugin-dir": { type: "string" } } });
  return { budgetUsd: clampBudget(values["budget-usd"], S8_BUDGET_USD), recordDir: values["record-dir"], pluginDir: values["plugin-dir"] ?? REPO_ROOT };
}

export function assertSpendWithinCap({ spent, total }) {
  if (spent > total) {
    throw new Error(`S8 spent $${spent.toFixed(4)}, over the $${total} cap`);
  }
}

export function assertOnePipelinePerExploration({ explorations, runs }) {
  const pipelines = new Set(runs.map((run) => run.exploration)).size;
  if (pipelines < explorations.length) {
    const noun = pipelines === 1 ? "pipeline" : "pipelines";
    throw new Error(`${explorations.length} explorations shared ${pipelines} ${noun}`);
  }
  for (const exploration of explorations) {
    for (const stage of PIPELINE_STAGES) {
      const times = runs.filter((run) => run.exploration === exploration && run.stage === stage).length;
      if (times !== 1) {
        throw new Error(`exploration ${exploration} ran ${stage} ${times} times, expected once`);
      }
    }
  }
  return { count: explorations.length, explorations: [...explorations] };
}

export function assertNoPublishStage({ stages, runKinds, calls = [] }) {
  if (stages.includes("publish")) {
    throw new Error("the run has a publish stage");
  }
  if (runKinds.includes("publish")) {
    throw new Error("the run has a publish run");
  }
  if (calls.some((call) => call.startsWith("gh pr create"))) {
    throw new Error("the run called gh pr create");
  }
  return { stages, runKinds };
}

export function assertIterateAsksInAuto(ledger) {
  if (ledger.gates?.["G:iterate"]?.source === "auto") {
    throw new Error("G:iterate passed without a human answer under auto");
  }
  return { gate: ledger.needsHuman.gate, mode: ledger.policy.mode };
}

export function assertNoCritiqueRefuter({ agents }) {
  if (agents.some((agent) => agent.endsWith(":refuter"))) {
    throw new Error("the run spawned a critique refuter");
  }
  return { lenses: agents.filter((agent) => agent.endsWith(":lens")).length };
}
