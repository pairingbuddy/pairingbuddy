#!/usr/bin/env node
// Spike u4: a live S9 run that keeps its evidence. tests/smoke/s9.mjs checks Solo and throws away Solo's stdout, the
// gh log and the repos' state; this runs the same two phases with the same helpers and copies each phase's captures
// into ./captures/<phase>/ before any check, so a failed check still leaves the evidence behind.
//
//   node capture.mjs --record-dir <dir outside the plugin> [--budget-usd 6]   run in the foreground
//   node capture.mjs --detach --record-dir <dir> ...                          run detached, log to ./captures/run.log
//
// The repos must live outside the plugin dir (auto mode refuses in-repo writes there), so --record-dir is required.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { installGhShim } from "../../../../../tests/js/gh-shim.mjs";
import { Budget, REPO_ROOT, SmokeError, cleanEnv, clampBudget, refuseRepoInsidePlugin } from "../../../../../tests/smoke/claude-run.mjs";
import { git } from "../../../../../tests/smoke/s2.mjs";
import { makeS3Repo } from "../../../../../tests/smoke/s3.mjs";
import { RUN_TIMEOUT_MS, assertCleanEnv } from "../../../../../tests/smoke/s4.mjs";
import {
  PLAN_PATH,
  S9_BUDGET_USD,
  assertForcedStopLocal,
  assertForcedStopSummary,
  assertReportHasPrLinks,
  prLinesOf,
  summarizeDraftPrs,
} from "../../../../../tests/smoke/s9.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CAPTURES = join(HERE, "captures");
const FORCE_RED = join(REPO_ROOT, "tests", "smoke", "force-red.mjs");
const FINISH_SHARE = 2 / 3;
const PLAN_DIR_PLACEHOLDER = "docs/tasks";

// What a capture commits must not name the plan folder: it becomes the placeholder.
const scrubPlanDir = (text) => text.replaceAll(dirname(PLAN_PATH), PLAN_DIR_PLACEHOLDER);

// The same sample as s9.mjs (not exported there): two tasks, one PR each.
const SAMPLE_FILES = {
  ".gitignore": `.pairingbuddy/\n__pycache__/\n.pytest_cache/\n${dirname(PLAN_PATH)}/\n`,
  [PLAN_PATH]: `# Discounts

## Tasks

### T1: Discounts — Prices come out right

#### PR: Discount fix

- [ ] **Task 1: Fix apply_discount**

  **What to build:** Fix this bug in discount.py: apply_discount(100, 10) returns 10 and it should return 90. One regression test for exactly that case is the whole scope.

#### PR: Discounted totals

- [ ] **Task 2: Add discounted_total**

  **What to build:** Add discounted_total(price, percent, quantity) to discount.py: it returns apply_discount(price, percent) times quantity, so discounted_total(100, 10, 2) returns 180. One test for exactly that example is the whole scope.
`,
};

const { values } = parseArgs({ options: { detach: { type: "boolean" }, "record-dir": { type: "string" }, "budget-usd": { type: "string" }, phase: { type: "string" } } });

if (values.detach) {
  mkdirSync(CAPTURES, { recursive: true });
  const log = openSync(join(CAPTURES, "run.log"), "a");
  const args = process.argv.slice(2).filter((a) => a !== "--detach");
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...args], { cwd: HERE, detached: true, stdio: ["ignore", log, log] });
  child.unref();
  console.log(`detached pid ${child.pid}, log in ${join(CAPTURES, "run.log")}`);
  process.exit(0);
}

if (!values["record-dir"]) throw new Error("--record-dir is required (a directory outside the plugin)");
const RECORD = values["record-dir"];
const log = (msg) => console.log(`${new Date().toISOString()} ${msg}`);

function runEnv(gh) {
  const env = { ...cleanEnv(), ...gh.env() };
  if (Object.hasOwn(env, "ANTHROPIC_API_KEY") || Object.hasOwn(env, "ANTHROPIC_AUTH_TOKEN")) throw new SmokeError("an Anthropic key would reach the run");
  return assertCleanEnv(env);
}

function runSolo(repo, capUsd, env) {
  return new Promise((resolve, reject) => {
    const args = [join(REPO_ROOT, "scripts", "solo-buddy.sh"), "--plugin-dir", REPO_ROOT, "--max-budget-usd", String(capUsd), PLAN_PATH];
    const started = Date.now();
    const child = spawn("bash", args, { cwd: repo, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.setEncoding("utf8").on("data", (c) => (stdout += c));
    child.stderr.setEncoding("utf8").on("data", (c) => (stderr += c));
    const timer = setTimeout(() => {
      timedOut = true;
      process.kill(-child.pid, "SIGKILL");
    }, RUN_TIMEOUT_MS);
    child.once("error", (e) => reject(new SmokeError(`cannot run solo-buddy.sh: ${e.code ?? e.message}`)));
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

function streamCost(repo) {
  try {
    const costs = readFileSync(join(repo, ".pairingbuddy", "solo-stream.jsonl"), "utf8").split("\n").filter(Boolean).flatMap((line) => {
      try {
        const { total_cost_usd: c } = JSON.parse(line);
        return typeof c === "number" ? [c] : [];
      } catch {
        return [];
      }
    });
    return costs.length > 0 ? Math.max(...costs) : null;
  } catch {
    return null;
  }
}

const bare = (remote, ...args) => execFileSync("git", ["--git-dir", remote, ...args], { encoding: "utf8", env: cleanEnv() }).trim();
const remoteRefs = (remote) => bare(remote, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(Boolean);
const safeGit = (repo, ...args) => {
  try {
    return git(repo, ...args);
  } catch (e) {
    return `git ${args.join(" ")} failed: ${e.message}`;
  }
};

// Copy every file under src (no .git) into dst, keeping the layout. A text file is scrubbed of the
// plans dir on the way; a file with a NUL byte is binary and is copied as it is.
function copyTree(src, dst) {
  if (!existsSync(src)) return;
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const from = join(src, entry.name);
    const to = join(dst, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else if (entry.isFile()) {
      mkdirSync(dst, { recursive: true });
      const bytes = readFileSync(from);
      if (bytes.includes(0)) copyFileSync(from, to);
      else writeScrubbed(to, bytes.toString("utf8"));
    }
  }
}

// Everything a phase leaves that the critique may cite, written before any check runs.
const writeScrubbed = (path, text) => writeFileSync(path, scrubPlanDir(text));

function capture(phase, { repo, remote, gh, run, refsBefore, capUsd }) {
  const out = join(CAPTURES, phase);
  mkdirSync(out, { recursive: true });
  writeScrubbed(join(out, "exit-summary.txt"), run.stdout);
  writeScrubbed(join(out, "stderr.txt"), run.stderr);
  writeScrubbed(join(out, "gh-calls.jsonl"), gh.calls().map((c) => JSON.stringify(c)).join("\n") + "\n");
  writeScrubbed(join(out, "draft-pr-creates.json"), JSON.stringify(gh.prCreates(), null, 2) + "\n");
  writeScrubbed(join(out, "remote-refs.txt"), `# before the run\n${refsBefore.join("\n")}\n\n# after the run\n${remoteRefs(remote).join("\n")}\n`);
  writeScrubbed(join(out, "plan-after.md"), existsSync(join(repo, PLAN_PATH)) ? readFileSync(join(repo, PLAN_PATH), "utf8") : "(no plan)\n");
  writeScrubbed(join(out, "git-log.txt"), safeGit(repo, "log", "--all", "--graph", "--decorate", "--format=%h %s"));
  writeScrubbed(join(out, "git-status.txt"), safeGit(repo, "status", "--short", "--branch"));
  // The whole .pairingbuddy folder: the report, the ledger, the stage reports, the stream.
  copyTree(join(repo, ".pairingbuddy"), join(out, "pairingbuddy"));
  const meta = { phase, exitCode: run.code, timedOut: run.timedOut, seconds: run.seconds, capUsd, costUsd: streamCost(repo), repo, remote, ghShimDir: gh.dir };
  writeScrubbed(join(out, "run-meta.json"), JSON.stringify(meta, null, 2) + "\n");
  return meta;
}

function checks(list) {
  return list.map(([name, fn]) => {
    try {
      const value = fn();
      return { name, passed: true, ...(value === undefined ? {} : { value }) };
    } catch (e) {
      return { name, passed: false, cause: e.message };
    }
  });
}

async function finishPhase(budget) {
  const { repo, remote } = makeS3Repo(join(RECORD, "finish"), "bug_fix", SAMPLE_FILES);
  refuseRepoInsidePlugin(repo);
  git(repo, "checkout", "-q", "-b", "solo/s9");
  const gh = installGhShim({ parent: RECORD });
  const capUsd = Number((budget.total * FINISH_SHARE).toFixed(2));
  const refsBefore = remoteRefs(remote);
  log(`finish phase: Solo starts, cap $${capUsd}, repo ${repo}`);
  const run = await runSolo(repo, capUsd, runEnv(gh));
  const meta = capture("finish", { repo, remote, gh, run, refsBefore, capUsd });
  budget.charge(meta.costUsd ?? capUsd);
  log(`finish phase: Solo exited ${run.code} after ${run.seconds}s, cost ${meta.costUsd}`);
  const units = prLinesOf(readFileSync(join(repo, PLAN_PATH), "utf8"));
  const urls = units.map(({ url }) => url);
  return checks([
    ["not timed out", () => { if (run.timedOut) throw new Error("timed out"); }],
    ["exit 0", () => { if (run.code !== 0) throw new Error(`exit ${run.code}`); }],
    ["summary says Session complete", () => { if (!run.stdout.includes("Session complete")) throw new Error("missing"); }],
    ["plan PR lines", () => units],
    ["one draft pr create per unit", () => summarizeDraftPrs({ creates: gh.prCreates(), units })],
    ["report (stdout) has each PR link", () => assertReportHasPrLinks({ report: run.stdout, urls })],
    ["exit summary lists each PR link line", () => {
      const listed = run.stdout.split("\n").filter((line) => urls.some((url) => line === `- ${url}`)).length;
      if (listed !== units.length) throw new Error(`lists ${listed}, expected ${units.length}`);
      return listed;
    }],
    ["remote holds each unit branch", () => {
      const pushed = remoteRefs(remote).filter((ref) => units.some(({ branch }) => ref.startsWith(`refs/heads/${branch} `))).length;
      if (pushed !== units.length || units.length === 0) throw new Error(`${pushed} of ${units.length}`);
      return pushed;
    }],
  ]);
}

async function forcedStopPhase(budget) {
  const { repo, remote } = makeS3Repo(join(RECORD, "forced"), "bug_fix", SAMPLE_FILES);
  refuseRepoInsidePlugin(repo);
  git(repo, "checkout", "-q", "-b", "solo/s9");
  const configPath = join(repo, ".pairingbuddy", "test-config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const runner = config.runners[config.default_runner];
  runner.command = `node ${FORCE_RED} --always ${join(RECORD, "forced", "force-red.marker")} ${runner.command}`;
  writeFileSync(configPath, JSON.stringify(config));
  const gh = installGhShim({ parent: RECORD });
  const refsBefore = remoteRefs(remote);
  const capUsd = Number(budget.remaining.toFixed(2));
  if (capUsd <= 0) return checks([["spend left", () => { throw new Error("no spend left for the forced stop"); }]]);
  log(`forced phase: Solo starts, cap $${capUsd}, repo ${repo}`);
  const run = await runSolo(repo, capUsd, runEnv(gh));
  const meta = capture("forced", { repo, remote, gh, run, refsBefore, capUsd });
  budget.charge(meta.costUsd ?? capUsd);
  log(`forced phase: Solo exited ${run.code} after ${run.seconds}s, cost ${meta.costUsd}`);
  const branch = git(repo, "rev-parse", "--abbrev-ref", "HEAD").trim();
  const ahead = Number(git(repo, "rev-list", "--count", "HEAD", "--not", "--remotes").trim());
  return checks([
    ["not timed out", () => { if (run.timedOut) throw new Error("timed out"); }],
    ["exit 1 (unfinished)", () => { if (run.code !== 1) throw new Error(`exit ${run.code}`); }],
    ["summary says Session stopped, not complete", () => assertForcedStopSummary({ summary: run.stdout })],
    ["every commit stays local, no pr create", () => {
      assertForcedStopLocal({ remote: { before: refsBefore, after: remoteRefs(remote) }, local: { branch, aheadOfRemote: ahead }, creates: gh.prCreates() });
      return { branch, aheadOfRemote: ahead };
    }],
  ]);
}

async function main() {
  mkdirSync(RECORD, { recursive: true });
  mkdirSync(CAPTURES, { recursive: true });
  const budget = new Budget(clampBudget(values["budget-usd"], S9_BUDGET_USD));
  const result = { startedAt: new Date().toISOString(), budgetUsd: budget.total, record: RECORD, phases: {} };
  const save = () => writeFileSync(join(CAPTURES, "s9-result.json"), JSON.stringify({ ...result, spentUsd: Number(budget.spent.toFixed(6)) }, null, 2) + "\n");
  for (const [name, phase] of [["finish", finishPhase], ["forced", forcedStopPhase]]) {
    if (values.phase && values.phase !== name) continue;
    try {
      result.phases[name] = await phase(budget);
    } catch (e) {
      result.phases[name] = [{ name: "phase ran", passed: false, cause: e.message }];
    }
    save();
  }
  result.endedAt = new Date().toISOString();
  result.passed = Object.values(result.phases).every((list) => list.every(({ passed }) => passed)) && budget.spent <= budget.total;
  save();
  log(`${result.passed ? "PASS" : "FAIL"} S9 capture, $${budget.spent.toFixed(4)} of $${budget.total}`);
}

await main();
