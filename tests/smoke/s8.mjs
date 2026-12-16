#!/usr/bin/env node
// Smoke S8: a design run with two explorations, on a cheap model, under one spend cap. It asserts one pipeline per
// exploration, that G:iterate asks the human even under the auto policy, no publish stage, no critique refuter, and
// that the run spends within its cap. Run by hand (`node tests/smoke/s8.mjs`), never by a suite; the unit tests in
// tests/js/smoke-s8.test.mjs exercise the pure helpers above the live run.

import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { parseLabel } from "../../shared-node/labels.mjs";
import { installGhShim } from "../js/gh-shim.mjs";
import { Budget, REPO_ROOT, SmokeError, clampBudget, readLedgerOrNull, runClaude } from "./claude-run.mjs";
import { RunRecorder } from "./run-recorder.mjs";
import { RECORDINGS, claudeEnv, makeS2Repo, position } from "./s2.mjs";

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
  if (ledger.needsHuman?.gate !== "G:iterate") {
    throw new Error("G:iterate is not the gate waiting for a human");
  }
  if (ledger.policy?.mode !== "auto") {
    throw new Error("the run is not in auto mode");
  }
  return { gate: ledger.needsHuman.gate, mode: ledger.policy.mode };
}

export function assertNoCritiqueRefuter({ agents }) {
  if (agents.some((agent) => agent.endsWith(":refuter"))) {
    throw new Error("the run spawned a critique refuter");
  }
  return { lenses: agents.filter((agent) => agent.endsWith(":lens")).length };
}

// ---------- the live run ----------

const DESIGN_TASK = "/pairingbuddy:design-ux Explore exactly two looks for a small dashboard, one calm and one bold. Keep each one tiny";
const EXPLORATION_COUNT = 2;
const DESIGN_STAGE = /^design-/;

function check(condition, message) {
  if (!condition) throw new SmokeError(message);
}

// Each design stage agent the run spawned, read from its label: the exploration is the label's item.
export function designRunsOf(spawns) {
  return spawns.flatMap(({ kind, name }) => {
    if (kind !== "workflow_agent") return [];
    try {
      const { stage, item } = parseLabel(name);
      return DESIGN_STAGE.test(stage) && item !== null ? [{ exploration: item, stage }] : [];
    } catch {
      return [];
    }
  });
}

export const explorationsOf = (runs) => [...new Set(runs.map(({ exploration }) => exploration))];

async function runS8(budget, record, out, pluginDir) {
  const { repo } = makeS2Repo(record, "bug_fix");
  const gh = installGhShim({ parent: record });
  const recorder = new RunRecorder(repo, out, { streamPath: join(record, "stream.jsonl") }).start();
  const result = { passed: false, cause: "", explorations: [] };
  try {
    try {
      await runClaude(repo, DESIGN_TASK, budget, { env: claudeEnv(gh), onLine: (event) => recorder.line(event), pluginDir });
    } finally {
      recorder.poll();
    }
    const ledger = readLedgerOrNull(repo);
    check(ledger !== null, "no design run ledger was left");
    check(ledger.policy?.mode === "auto", `the run's policy is ${ledger.policy?.mode}, expected auto`);
    const spawns = recorder.spawns();
    const runs = designRunsOf(spawns);
    const explorations = explorationsOf(runs);
    check(explorations.length === EXPLORATION_COUNT, `the run opened ${explorations.length} explorations, expected ${EXPLORATION_COUNT}`);
    result.explorations = assertOnePipelinePerExploration({ explorations, runs }).explorations;
    check(ledger.needsHuman?.gate === "G:iterate", `the run is not waiting at G:iterate: ${position(ledger)}`);
    result.iterate = assertIterateAsksInAuto(ledger);
    const stages = recorder.snapshots.flatMap((snapshot) => snapshot.stages.map(({ name }) => name));
    const calls = gh.calls().map(({ argv }) => `gh ${argv.join(" ")}`);
    result.noPublish = assertNoPublishStage({ stages, runKinds: recorder.snapshots.map(({ kind }) => kind), calls });
    result.critique = assertNoCritiqueRefuter({ agents: spawns.flatMap(({ agentType, name }) => (typeof (agentType ?? name) === "string" ? [agentType ?? name] : [])) });
    assertSpendWithinCap({ spent: budget.spent, total: budget.total });
    result.passed = true;
  } catch (e) {
    // The assertion helpers throw plain errors; any of them, or a SmokeError, is the run's failure cause.
    result.cause = `${e.constructor.name}: ${e.message}; ${position(recorder.last)}`;
  } finally {
    recorder.stop();
  }
  return { ...result, costUsd: Number(budget.spent.toFixed(6)), costUpperBound: budget.upperBound };
}

async function main() {
  const { budgetUsd, recordDir, pluginDir } = parseOptions(process.argv.slice(2));
  const record = recordDir ?? mkdtempSync(join(tmpdir(), "pb-smoke-s8-"));
  mkdirSync(record, { recursive: true });
  const out = join(RECORDINGS, `s8-${new Date().toISOString().replaceAll(":", "-")}`);
  const result = await runS8(new Budget(budgetUsd), record, out, pluginDir);
  console.log(JSON.stringify(result));
  console.log(`${result.passed ? "PASS" : "FAIL"} S8, $${result.costUsd}${result.costUpperBound ? " at most" : ""}, repo in ${record}, recorded in ${out}`);
  return result.passed ? 0 : 1;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main();
