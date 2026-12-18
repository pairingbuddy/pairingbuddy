// A long pb verb (the full suite, the baseline, the build's recheck, a checkpoint that runs the suite) can outlive the
// Bash call a workflow's runner makes: the caller is cut off (exit 143 at its 10-minute cap, or 144 with no output) while
// the run goes on. pb runs such a verb as a detached job keyed by its words, waits for it within a bound, and a caller
// that comes back with the same words attaches to the running job or collects its result. Only one run ever happens.
//
// No test here waits a fixed time for a state: each waits on the state itself (a file, a process, a caller's poll), so a
// loaded machine only makes it slower. A wait bound is a hang guard (HANG_GUARD_MS), never what makes a test pass.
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
import { JOB_ENV, collect, jobPaths, runAsJob, waiterPids } from "../../shared-node/long-job.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CALLS = "calls.jsonl";
const STILL_RUNNING_EXIT = 75;
const HANG_GUARD_MS = 60_000;

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// The fake suite logs each start, then runs until the test lets it end: the test writes SUITE_MAY_END once the state it
// needs holds. The file is in .git, out of the working tree a suite run is keyed by.
const SUITE_MAY_END = join(".git", "suite-may-end");
const gatedSuite = `
import { appendFileSync, existsSync } from "node:fs";
appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify(process.argv.slice(2)) + "\\n");
while (!existsSync(${JSON.stringify(SUITE_MAY_END)})) await new Promise((resolve) => setTimeout(resolve, 20));
`;

function makeRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-long-job-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  const config = { source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake" };
  const configText = JSON.stringify(config);
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  writeFileSync(join(dir, "fake.mjs"), gatedSuite);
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
    letSuiteEnd: () => writeFileSync(join(dir, SUITE_MAY_END), ""),
  };
}

const jobsDir = (repo) => join(repo.dir, ".pairingbuddy", "run", "jobs");
const jobFiles = (repo, suffix) => (existsSync(jobsDir(repo)) ? readdirSync(jobsDir(repo)).filter((name) => name.includes(suffix)) : []);

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

// Waits until done() holds; the bound only stops a broken run from hanging the suite.
async function eventually(done, what) {
  for (const start = Date.now(); !done(); await new Promise((resolve) => setTimeout(resolve, 20))) {
    if (Date.now() - start > HANG_GUARD_MS) assert.fail(`waited ${HANG_GUARD_MS} ms for ${what}`);
  }
}

function pb(repo, args, { waitMs } = {}) {
  const env = { ...process.env, ...(waitMs === undefined ? {} : { PB_JOB_WAIT_MS: String(waitMs) }) };
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env, timeout: 2 * HANG_GUARD_MS });
  return { code: status, stdout, stderr };
}

// The pause between an in-process caller's polls, making one state change per poll: each step runs as the caller pauses,
// so its next poll sees that state, whatever the load. With the steps taken it yields at once. taken() counts them.
function pollSteps(...steps) {
  let next = 0;
  const pause = async () => {
    if (next < steps.length) steps[next++]();
    else await new Promise((resolve) => setImmediate(resolve));
  };
  pause.taken = () => next;
  return pause;
}

// A job record and a stub cli for an in-process caller: the stub, run as the job, says so, then records a pass, in the
// order and the way a real job does (recordJobExit: the done file at exit, after its output, written aside and renamed).
function jobRoot() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pb-long-job-")));
  tempDirs.push(root);
  const words = ["test", "--full"];
  const scope = { stage: null, attempt: null };
  const paths = jobPaths(root, words, scope);
  mkdirSync(paths.dir, { recursive: true });
  const cli = join(root, "stub.cjs");
  writeFileSync(cli, `const fs = require("node:fs");
console.log("ran again");
const done = process.env.${JOB_ENV};
fs.writeFileSync(done + ".tmp", "0");
fs.renameSync(done + ".tmp", done);`);
  return { root, words, scope, paths, cli };
}

const endedPid = () => spawnSync(process.execPath, ["-e", ""]).pid;

test("a full suite longer than the wait bound says it is still running, and the same command again returns its run", () => {
  const repo = makeRepo();
  const first = pb(repo, ["test", "--full"], { waitMs: 200 });
  assert.equal(first.code, STILL_RUNNING_EXIT, first.stderr);
  assert.match(first.stderr, /^pb: still running: pb test --full\b.*run the same command again/m);
  repo.letSuiteEnd();
  const second = pb(repo, ["test", "--full"], { waitMs: HANG_GUARD_MS });
  assert.equal(second.code, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).key, "full");
  assert.equal(repo.calls().length, 1, "the suite ran once");
  assert.equal(repo.ledger().tests.full.passed, true);
});

test("a caller killed mid-run leaves the suite running, and the same command again collects that run", async () => {
  const repo = makeRepo();
  const caller = spawn(process.execPath, [CLI, "test", "--full"], { cwd: repo.dir, stdio: "ignore" });
  const exited = new Promise((resolve) => caller.on("exit", resolve));
  // Killed once the suite runs: a caller killed before it started the job leaves no run to collect.
  await eventually(() => repo.calls().length > 0, "the suite to start");
  caller.kill("SIGKILL");
  await exited;
  repo.letSuiteEnd();
  const again = pb(repo, ["test", "--full"], { waitMs: HANG_GUARD_MS });
  assert.equal(again.code, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).key, "full");
  assert.equal(repo.calls().length, 1, "the suite ran once");
});

test("two callers at once share one suite run", async () => {
  const repo = makeRepo();
  const run = () => new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, "test", "--full"], { cwd: repo.dir, env: { ...process.env, PB_JOB_WAIT_MS: String(HANG_GUARD_MS) } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("exit", (code) => resolve({ code, stdout, stderr }));
  });
  const both = Promise.all([run(), run()]);
  // The suite ends once both callers wait on it, however long a loaded machine takes to start them.
  await eventually(() => jobFiles(repo, ".wait-").length === 2, "both callers to wait on the job");
  repo.letSuiteEnd();
  const [a, b] = await both;
  assert.equal(a.code, 0, a.stderr);
  assert.equal(b.code, 0, b.stderr);
  assert.equal(repo.calls().length, 1, "the suite ran once");
});

test("a job whose process died with no result is run again, not waited on", async () => {
  const repo = makeRepo();
  const first = pb(repo, ["test", "--full"], { waitMs: 100 });
  assert.equal(first.code, STILL_RUNNING_EXIT, first.stderr);
  // The job's own process is killed before it records a result, as a crash or a reboot would, once its suite has started.
  await eventually(() => repo.calls().length > 0, "the suite to start");
  const [{ pid }] = jobFiles(repo, ".json").map((name) => JSON.parse(readFileSync(join(jobsDir(repo), name), "utf8")));
  process.kill(pid, "SIGKILL");
  await eventually(() => !isAlive(pid), "the job's process to end");
  repo.letSuiteEnd();
  const second = pb(repo, ["test", "--full"], { waitMs: HANG_GUARD_MS });
  assert.equal(second.code, 0, second.stderr);
  assert.equal(repo.calls().length, 2, "the dead job's suite started, then a new run");
});

test("a suite run nobody collected is not handed to a caller whose working tree changed since", async () => {
  const repo = makeRepo();
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "start"], { cwd: repo.dir });
  const first = pb(repo, ["test", "--full"], { waitMs: 50 });
  assert.equal(first.code, STILL_RUNNING_EXIT, first.stderr);
  repo.letSuiteEnd();
  await eventually(() => jobFiles(repo, ".done").length > 0, "the job to record its result");
  writeFileSync(join(repo.dir, "changed.txt"), "a change after the run started\n");
  const second = pb(repo, ["test", "--full"], { waitMs: HANG_GUARD_MS });
  assert.equal(second.code, 0, second.stderr);
  assert.equal(repo.calls().length, 2, "the changed tree ran the suite again");
});

// Callers sharing a job run side by side, and the last one to collect clears the job folder: under load one caller listed
// the waiters of a folder another had just cleared, and failed with ENOENT instead of returning the run (2026-12-17).
test("a job folder another caller cleared has no waiters left", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pb-long-job-")));
  tempDirs.push(root);

  const waiters = waiterPids(jobPaths(root, ["test", "--full"], { stage: null, attempt: null }));

  assert.deepEqual(waiters, []);
});

// The same race one read later: the folder is cleared between seeing the result and reading it. That is no result.
test("a result cleared while it is read is no result", () => {
  const { paths } = jobRoot();
  writeFileSync(paths.done, "0");

  const result = collect(paths);

  assert.equal(result, null);
});

// A clear takes the job's output first and its record last. A caller polling in between sees a finished job with no
// result: that job is being cleared, not dead, and the caller runs the words again once the record is gone.
test("a job caught halfway through another caller's clear is not a dead job", async () => {
  const { root, words, scope, paths, cli } = jobRoot();
  writeFileSync(paths.out, "");
  writeFileSync(paths.job, JSON.stringify({ pid: process.pid, words, head: null, startedAt: Date.now() }));
  const ended = endedPid();
  const pause = pollSteps(
    () => {
      rmSync(paths.out, { force: true });
      writeFileSync(paths.job, JSON.stringify({ pid: ended, words, head: null, startedAt: Date.now() }));
    },
    () => rmSync(paths.dir, { recursive: true, force: true }),
  );

  const result = await runAsJob({ cli, root, words, scope, head: null, waitMs: HANG_GUARD_MS, pause });

  assert.equal(pause.taken(), 2, "the caller polled the half-cleared job, then the cleared folder");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trim(), "ran again");
});

// A caller can be ended between claiming the job and starting it (a tool that ends a timed-out call's whole process tree).
// Its claim names no job process; with the claimer gone it is a dead job, run again, not one every later caller waits on.
test("a claim whose caller ended before it started the job is run again", async () => {
  const { root, words, scope, paths, cli } = jobRoot();
  writeFileSync(paths.job, JSON.stringify({ words, head: null, startedAt: Date.now(), claimer: endedPid() }));

  const result = await runAsJob({ cli, root, words, scope, head: null, waitMs: HANG_GUARD_MS });

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trim(), "ran again");
});

// A caller that attached to a job as the last waiter collected and cleared it finds no job and no result: it starts the
// words again at once, as any later call with the same words does, instead of waiting out its bound for a run nobody runs.
test("a caller whose job was cleared under it runs the words again", async () => {
  const { root, words, scope, paths, cli } = jobRoot();
  writeFileSync(paths.job, JSON.stringify({ pid: process.pid, words, head: null, startedAt: Date.now() }));
  const pause = pollSteps(() => rmSync(paths.dir, { recursive: true, force: true }));

  const result = await runAsJob({ cli, root, words, scope, head: null, waitMs: HANG_GUARD_MS, pause });

  assert.equal(pause.taken(), 1, "the caller polled the cleared folder");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trim(), "ran again");
});
