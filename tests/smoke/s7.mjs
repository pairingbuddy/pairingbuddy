#!/usr/bin/env node
// Smoke S7: re-plan on a tiny plan. The assertions live here; the live run (`node tests/smoke/s7.mjs`) is a final
// check, never run by a suite. It runs under --max-budget-usd, the $6 cap, and reads the ledger the run leaves.

import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { installGhShim } from "../js/gh-shim.mjs";
import { Budget, REPO_ROOT, SmokeError, cleanEnv, humanPb, readLedgerOrNull, runClaude, sessionOf } from "./claude-run.mjs";
import { RunRecorder } from "./run-recorder.mjs";
import { makeS3Repo } from "./s3.mjs";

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

// A task block is its task line plus the indented and blank lines after it, up to the next line that is neither,
// without the blank lines at its end: a heading after the task is not part of it.
function taskBlocks(plan) {
  const blocks = [];
  let open = null;
  for (const line of plan.split("\n")) {
    if (/^- \[[ x]\] /.test(line)) {
      open = [line];
      blocks.push(open);
    } else if (open && (line === "" || /^\s/.test(line))) open.push(line);
    else open = null;
  }
  return blocks.map((lines) => lines.join("\n").replace(/\n+$/, ""));
}

// A checked task must come back as a whole task block, byte for byte: a grown or shrunk block does not match.
export function assertCheckedBytes(before, after) {
  const kept = new Set(taskBlocks(after));
  for (const block of taskBlocks(before).filter((task) => task.startsWith("- [x] "))) {
    if (kept.has(block)) continue;
    const title = block.match(/\*\*(Task \d+)/)?.[1] ?? block.split("\n")[0];
    throw new Error(`S7: checked ${title} changed in the re-plan`);
  }
}

// Every `PR:` heading of the plan before the re-plan is still a line of the plan after it.
export function assertPrLinesStay(before, after) {
  const kept = new Set(after.split("\n"));
  for (const line of before.split("\n").filter((text) => /^#{1,6} PR:/.test(text))) {
    if (!kept.has(line)) throw new Error(`S7: the line "${line}" is gone after the re-plan`);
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

// ---------- the live run ----------

export const PLAN_PATH = "docs/plans/discounts.md";
export const MAX_HUMAN_APPROVALS = 4;
const PLAN_GATE = "G:plan-done";

export const SAMPLE_PLAN = `# Discounts

## Tasks

### T1: Discounts — Prices come out right

#### PR: Discount fix

- [x] **Task 1: Fix apply_discount**

  **What to build:** Fix apply_discount(100, 10) to return 90.

- [ ] **Task 2: Add line_total**

  **What to build:** Add line_total(price, quantity) to discount.py.
`;

const PROMPT = `/pairingbuddy:plan Re-plan ${PLAN_PATH}: keep Task 1, which is done, and plan only what is left. A tiny plan is enough.`;

// The ledger the assertions read, built from the run's snapshots: each plan stage once, in the order first seen, and
// each gate the human was asked, in order.
export function ledgerOfSnapshots(snapshots) {
  const plan = snapshots.filter(({ kind }) => kind === "plan");
  const stages = [];
  for (const { stage } of plan) {
    if (stage?.name && !stages.some(({ name }) => name === stage.name)) stages.push({ name: stage.name });
  }
  const gates = [];
  for (const { needsHuman } of plan) {
    if (needsHuman?.gate && gates.at(-1) !== needsHuman.gate) gates.push(needsHuman.gate);
  }
  return { stages, gates };
}

export function makeS7Repo(record) {
  return makeS3Repo(record, "new_feature", { ".gitignore": ".pairingbuddy/\n__pycache__/\n.pytest_cache/\n", [PLAN_PATH]: SAMPLE_PLAN });
}

async function runS7(budget, record, pluginDir) {
  const { repo } = makeS7Repo(record);
  const gh = installGhShim({ parent: record });
  const recorder = new RunRecorder(repo, join(record, "recording"), { streamPath: join(record, "stream.jsonl") }).start();
  const result = { passed: false, cause: "" };
  try {
    let prompt = PROMPT;
    let resume = null;
    for (let approvals = 0; ; approvals += 1) {
      const from = recorder.stream.length;
      await runClaude(repo, prompt, budget, { env: { ...cleanEnv(), ...gh.env() }, onLine: (event) => recorder.line(event), pluginDir, resume });
      recorder.poll();
      const ledger = readLedgerOrNull(repo);
      const asking = ledger?.stop === null ? ledger.needsHuman : null;
      if (!asking || approvals >= MAX_HUMAN_APPROVALS) break;
      const approved = humanPb(repo, gh, pluginDir, "human", "approve", asking.gate);
      if (approved.code !== 0) throw new SmokeError(`pb human approve ${asking.gate}: exit ${approved.code}, ${approved.stderr}`);
      prompt = `I ran the approve command for ${asking.gate}. Continue.`;
      resume = sessionOf(recorder.stream.slice(from));
      if (resume === null) throw new SmokeError("the run's stream has no session id to resume");
    }
    assertOrder(ledgerOfSnapshots(recorder.snapshots));
    const replanned = readFileSync(join(repo, PLAN_PATH), "utf8");
    assertCheckedBytes(SAMPLE_PLAN, replanned);
    assertPrLinesStay(SAMPLE_PLAN, replanned);
    assertWithinCap(Number(budget.spent.toFixed(6)));
    result.passed = true;
  } catch (e) {
    result.cause = e.message;
    if (!(e instanceof SmokeError) && !/^S7:/.test(e.message)) throw e;
  } finally {
    recorder.stop();
  }
  return { ...result, costUsd: Number(budget.spent.toFixed(6)), costUpperBound: budget.upperBound };
}

async function main() {
  const argv = process.argv.slice(2);
  const { budgetUsd } = parseOptions(argv);
  const at = argv.indexOf("--plugin-dir");
  const pluginDir = at === -1 ? REPO_ROOT : argv[at + 1];
  const record = mkdtempSync(join(tmpdir(), "pb-smoke-s7-"));
  mkdirSync(record, { recursive: true });
  const result = await runS7(new Budget(budgetUsd), record, pluginDir);
  console.log(JSON.stringify(result));
  console.log(`${result.passed ? "PASS" : "FAIL"} S7, $${result.costUsd}${result.costUpperBound ? " at most" : ""}, repo in ${record}`);
  return result.passed ? 0 : 1;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main();
