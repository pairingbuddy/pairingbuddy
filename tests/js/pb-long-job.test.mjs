// A long pb verb (the full suite, the baseline, the build's recheck, a checkpoint that runs the suite) can outlive the
// Bash call a workflow's runner makes: the caller is cut off (exit 143 at its 10-minute cap, or 144 with no output) while
// the run goes on. pb runs such a verb as a detached job keyed by its words, waits for it within a bound, and a caller
// that comes back with the same words attaches to the running job or collects its result. Only one run ever happens.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CALLS = "calls.jsonl";
const STILL_RUNNING_EXIT = 75;

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// A suite that logs each start, then takes `ms` to pass.
const slowSuite = (ms) => `
import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify(process.argv.slice(2)) + "\\n");
await new Promise((resolve) => setTimeout(resolve, ${ms}));
`;

function makeRepo({ suiteMs }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-long-job-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  const config = { source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake" };
  const configText = JSON.stringify(config);
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  writeFileSync(join(dir, "fake.mjs"), slowSuite(suiteMs));
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: null,
    owner: { sessionId: null, lastSeen: null }, task: "long job", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
  });
  return {
    dir,
    ledger: () => readLedger(ledgerPath),
    calls: () => (existsSync(join(dir, CALLS)) ? readFileSync(join(dir, CALLS), "utf8").trim().split("\n").filter(Boolean) : []),
  };
}

const jobsDir = (repo) => join(repo.dir, ".pairingbuddy", "run", "jobs");

// Blocks until done() holds; the bound only stops a broken run from hanging the suite.
function waitUntil(done, what, boundMs = 60_000) {
  const tick = new Int32Array(new SharedArrayBuffer(4));
  for (const start = Date.now(); !done(); Atomics.wait(tick, 0, 0, 20)) {
    if (Date.now() - start > boundMs) assert.fail(`waited ${boundMs} ms for ${what}`);
  }
}

function pb(repo, args, { waitMs } = {}) {
  const env = { ...process.env, ...(waitMs === undefined ? {} : { PB_JOB_WAIT_MS: String(waitMs) }) };
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env, timeout: 30_000 });
  return { code: status, stdout, stderr };
}

test("a full suite longer than the wait bound says it is still running, and the same command again returns its run", () => {
  const repo = makeRepo({ suiteMs: 1500 });
  const first = pb(repo, ["test", "--full"], { waitMs: 200 });
  assert.equal(first.code, STILL_RUNNING_EXIT, first.stderr);
  assert.match(first.stderr, /^pb: still running: pb test --full\b.*run the same command again/m);
  const second = pb(repo, ["test", "--full"], { waitMs: 10_000 });
  assert.equal(second.code, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).key, "full");
  assert.equal(repo.calls().length, 1, "the suite ran once");
  assert.equal(repo.ledger().tests.full.passed, true);
});

test("a caller killed mid-run leaves the suite running, and the same command again collects that run", async () => {
  const repo = makeRepo({ suiteMs: 1500 });
  const caller = spawn(process.execPath, [CLI, "test", "--full"], { cwd: repo.dir, stdio: "ignore" });
  await new Promise((resolve) => setTimeout(resolve, 400));
  caller.kill("SIGKILL");
  await new Promise((resolve) => caller.on("exit", resolve));
  const again = pb(repo, ["test", "--full"], { waitMs: 10_000 });
  assert.equal(again.code, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).key, "full");
  assert.equal(repo.calls().length, 1, "the suite ran once");
});

test("two callers at once share one suite run", async () => {
  const repo = makeRepo({ suiteMs: 1200 });
  const run = () => new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, "test", "--full"], { cwd: repo.dir, env: { ...process.env, PB_JOB_WAIT_MS: "10000" } });
    let stdout = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.on("exit", (code) => resolve({ code, stdout }));
  });
  const [a, b] = await Promise.all([run(), run()]);
  assert.equal(a.code, 0);
  assert.equal(b.code, 0);
  assert.equal(repo.calls().length, 1, "the suite ran once");
});

test("a job whose process died with no result is run again, not waited on", async () => {
  const repo = makeRepo({ suiteMs: 800 });
  const first = pb(repo, ["test", "--full"], { waitMs: 100 });
  assert.equal(first.code, STILL_RUNNING_EXIT, first.stderr);
  // The job's own process is killed before it records a result, as a crash or a reboot would, once its suite has started.
  for (let waited = 0; repo.calls().length === 0 && waited < 10_000; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  const jobs = join(repo.dir, ".pairingbuddy", "run", "jobs");
  const job = JSON.parse(readFileSync(join(jobs, readdirSync(jobs).find((name) => name.endsWith(".json"))), "utf8"));
  process.kill(job.pid, "SIGKILL");
  await new Promise((resolve) => setTimeout(resolve, 100));
  const second = pb(repo, ["test", "--full"], { waitMs: 10_000 });
  assert.equal(second.code, 0, second.stderr);
  assert.equal(repo.calls().length, 2, "the dead job's suite started, then a new run");
});

test("a suite run nobody collected is not handed to a caller whose working tree changed since", () => {
  const repo = makeRepo({ suiteMs: 600 });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "start"], { cwd: repo.dir });
  const first = pb(repo, ["test", "--full"], { waitMs: 50 });
  assert.equal(first.code, STILL_RUNNING_EXIT, first.stderr);
  // The run ends uncollected: its done file is the fact, not a guess at how long a loaded machine takes.
  waitUntil(() => existsSync(jobsDir(repo)) && readdirSync(jobsDir(repo)).some((name) => name.endsWith(".done")), "the job to record its result");
  writeFileSync(join(repo.dir, "changed.txt"), "a change after the run started\n");
  const second = pb(repo, ["test", "--full"], { waitMs: 10_000 });
  assert.equal(second.code, 0, second.stderr);
  assert.equal(repo.calls().length, 2, "the changed tree ran the suite again");
});
