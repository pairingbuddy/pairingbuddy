#!/usr/bin/env node
// Smoke S8: a design run with two explorations, on a cheap model, under one spend cap. It asserts that the explorations
// ran one after another with one final gallery, that G:iterate asks the human even under the auto policy, no publish
// stage, and that the run spends within its cap. Run by hand (`node tests/smoke/s8.mjs`), never by a suite; the unit tests in
// tests/js/smoke-s8.test.mjs exercise the pure helpers above the live run.

import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { installGhShim } from "../js/gh-shim.mjs";
import { Budget, REPO_ROOT, SmokeError, clampBudget, readLedgerOrNull, runClaude } from "./claude-run.mjs";
import { RunRecorder } from "./run-recorder.mjs";
import { RECORDINGS, claudeEnv, makeS2Repo, position } from "./s2.mjs";

export const S8_BUDGET_USD = 6;

const EXPLORATION_STAGES = ["design-domain", "design-build"];
const GALLERY_STAGE = "design-gallery";

export function parseOptions(argv) {
  const { values } = parseArgs({ args: argv, options: { "budget-usd": { type: "string" }, "record-dir": { type: "string" }, "plugin-dir": { type: "string" } } });
  return { budgetUsd: clampBudget(values["budget-usd"], S8_BUDGET_USD), recordDir: values["record-dir"], pluginDir: values["plugin-dir"] ?? REPO_ROOT };
}

export function assertSpendWithinCap({ spent, total }) {
  if (spent > total) {
    throw new Error(`S8 spent $${spent.toFixed(4)}, over the $${total} cap`);
  }
}

export function assertExplorationsInSequence({ explorations, runs }) {
  const own = runs.filter(({ stage }) => stage !== GALLERY_STAGE);
  for (const exploration of explorations) {
    for (const stage of EXPLORATION_STAGES) {
      const times = own.filter((run) => run.exploration === exploration && run.stage === stage).length;
      if (times !== 1) {
        throw new Error(`exploration ${exploration} ran ${stage} ${times} times, expected once`);
      }
    }
  }
  // One after another: each exploration's runs sit together, so there are as many blocks as explorations.
  const blocks = own.filter((run, i) => run.exploration !== own[i - 1]?.exploration).length;
  if (blocks > explorations.length) {
    throw new Error("the explorations ran interleaved, not one after another");
  }
  const galleries = runs.length - own.length;
  if (galleries !== 1) {
    throw new Error(`the run ran ${GALLERY_STAGE} ${galleries} times, expected once`);
  }
  if (runs.at(-1).stage !== GALLERY_STAGE) {
    throw new Error(`${GALLERY_STAGE} was not the last stage run`);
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

// ---------- the live run ----------

const DESIGN_TASK = "/pairingbuddy:design-ux Explore exactly two looks for a small dashboard, one calm and one bold. Keep each one tiny, with one pass each and no reruns";
const EXPLORATION_COUNT = 2;
const DESIGN_STAGE = /^design-/;

function check(condition, message) {
  if (!condition) throw new SmokeError(message);
}

// Each design stage the session started, read from its Workflow call: the stage agents' labels name no exploration.
export function designRunsOf(stream) {
  const calls = stream.flatMap(({ event }) => (event.type === "assistant" ? event.message.content : []));
  return calls.flatMap(({ type, name, input }) => {
    if (type !== "tool_use" || name !== "Workflow") return [];
    const stage = String(input.name).split(":").at(-1);
    return DESIGN_STAGE.test(stage) ? [{ exploration: input.args?.name, stage }] : [];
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
    const runs = designRunsOf(recorder.stream);
    const explorations = explorationsOf(runs);
    check(explorations.length === EXPLORATION_COUNT, `the run opened ${explorations.length} explorations, expected ${EXPLORATION_COUNT}`);
    result.explorations = assertExplorationsInSequence({ explorations, runs }).explorations;
    check(ledger.needsHuman?.gate === "G:iterate", `the run is not waiting at G:iterate: ${position(ledger)}`);
    result.iterate = assertIterateAsksInAuto(ledger);
    const stages = recorder.snapshots.flatMap((snapshot) => snapshot.stages.map(({ name }) => name));
    const calls = gh.calls().map(({ argv }) => `gh ${argv.join(" ")}`);
    result.noPublish = assertNoPublishStage({ stages, runKinds: recorder.snapshots.map(({ kind }) => kind), calls });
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
