// A long pb verb runs as a detached job, so the Bash call that started it can be cut off without losing the run: a
// workflow's runner is stopped at its 10-minute cap (exit 143) or sooner with no output (exit 144), while the suite goes on.
// The job is keyed by the verb's words and the stage attempt. A caller waits within a bound below the runner's cap, then
// says the job is still running (STILL_RUNNING_EXIT), and the workflow runs the same command again: that caller attaches
// to the running job, or collects the result a cut-off caller left behind, so the suite runs once.
//
// Each waiting caller leaves a waiter mark. The last live waiter to collect a result clears the job, so a later call with the
// same words is a new run. A result with no live waiter (its caller was cut off, or gave up with "still running") stays
// for the next call with the same words.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";

// EX_TEMPFAIL: try again later.
export const STILL_RUNNING_EXIT = 75;
export const STILL_RUNNING = "still running";
// Below the runner's 600000 ms Bash timeout, so a caller always prints before it is cut off.
export const DEFAULT_WAIT_MS = 540_000;
// A result nobody collected is a cut-off caller's for this long; older, the words are run again.
export const UNCOLLECTED_MS = 30 * 60_000;
const POLL_MS = 100;
// Set in the job's own process, so the job runs the verb itself and never starts another job.
export const JOB_ENV = "PB_JOB_DONE";
// A person who stops the caller with Ctrl-C (SIGINT) stops its job, as a pb run in place always did. A caller cut off
// for time leaves the job running: the Bash tool ends a call past its timeout with SIGTERM (exit 143), and a closed
// terminal sends SIGHUP; the same command again collects the run (T11w, 2026-12-11: each cut-off call started the suite
// again from nothing).
const FORWARDED_SIGNALS = ["SIGINT"];
const LEFT_RUNNING_SIGNALS = ["SIGTERM", "SIGHUP"];

const FLAGGED_TEST = new Set(["--full", "--baseline"]);

// The verbs that run a suite and so can take longer than a Bash call is allowed, with a run open or not
// (tests/js/suite-verbs-as-jobs.test.mjs finds every verb that reaches a suite run and checks it is here).
const LONG_VERBS = new Set(["tdd recheck", "checkpoint", "stage finish", "unit status", "unit rebase", "unit merge", "human take-base", "publish"]);
export function isLongVerb(name, args) {
  if (name === "test") return args.length === 1 && FLAGGED_TEST.has(args[0]);
  return LONG_VERBS.has(name);
}

const jobsDirOf = (root) => join(root, ".pairingbuddy", "run", "jobs");

export function jobPaths(root, words, scope) {
  const id = createHash("sha256").update(JSON.stringify({ words, scope })).digest("hex").slice(0, 16);
  const base = join(jobsDirOf(root), id);
  return { id, dir: jobsDirOf(root), job: `${base}.json`, out: `${base}.out`, err: `${base}.err`, done: `${base}.done`, end: `${base}.end`, waiter: (pid) => `${base}.wait-${pid}` };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

// Callers collect side by side: the folder may be gone already, cleared by the one that collected last.
export function waiterPids(paths) {
  const prefix = `${paths.id}.wait-`;
  let names;
  try {
    names = readdirSync(paths.dir);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  return names.filter((name) => name.startsWith(prefix)).map((name) => Number.parseInt(name.slice(prefix.length), 10)).filter(Number.isInteger);
}

// The folder goes with its last job, so a run leaves no trace of the jobs it ran. The output goes first and the record
// last: a caller polling meanwhile sees a job with no output, which is being cleared (isDead), and then no job at all.
function clear(paths) {
  for (const pid of waiterPids(paths)) rmSync(paths.waiter(pid), { force: true });
  for (const path of [paths.out, paths.err, paths.done, paths.end, paths.job]) rmSync(path, { force: true });
  try {
    rmdirSync(paths.dir);
  } catch {
    // Another job is still there.
  }
}

// A job file is claimed exclusively, so of two callers that start at once only one starts the job.
function claim(paths, record) {
  try {
    writeFileSync(paths.job, JSON.stringify(record), { flag: "wx" });
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}

// The job is started through a launcher that exits at once, so the job is no descendant of its caller: a tool that ends a
// call past its timeout by ending the caller's whole process tree leaves the job running (2026-12-12: a pb test --full cut
// off at ten minutes took its job down with it). The launcher prints the job's pid.
const LAUNCHER = `const { openSync } = require("node:fs");
const { spawn } = require("node:child_process");
const [out, err, ...argv] = process.argv.slice(1);
const child = spawn(process.execPath, argv, { detached: true, stdio: ["ignore", openSync(out, "a"), openSync(err, "a")], env: process.env });
child.unref();
process.stdout.write(String(child.pid));`;

function start({ cli, words, paths, head }) {
  closeSync(openSync(paths.out, "w"));
  closeSync(openSync(paths.err, "w"));
  const launched = spawnSync(process.execPath, ["-e", LAUNCHER, paths.out, paths.err, cli, ...words], {
    cwd: process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, [JOB_ENV]: paths.done },
  });
  const pid = Number.parseInt(launched.stdout, 10);
  if (launched.status !== 0 || !Number.isInteger(pid)) throw new Error(`the job for pb ${words.join(" ")} did not start: ${String(launched.stderr).trim()}`);
  writeFileSync(paths.job, JSON.stringify({ pid, words, head, startedAt: Date.now() }));
}

// A finished result is kept for a caller when it is fresh and, for a suite run, ran on the tree the caller is at, or left
// the tree there: pb unit status may merge the moved base in before its suite, so its cut-off caller comes back to a new HEAD.
function collectable(paths, head) {
  const job = readJson(paths.job);
  const done = statOrNull(paths.done);
  if (job === null || done === null) return false;
  const fresh = Date.now() - done.mtimeMs < UNCOLLECTED_MS;
  const endedAt = readOrNull(paths.end);
  return fresh && (job.head === null || job.head === undefined || job.head === head || endedAt === head);
}

// Callers share the folder, and one may clear it under another: a file gone mid-read is read as absent.
function readOrNull(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

function statOrNull(path) {
  try {
    return statSync(path);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

// A job file whose process is gone with no result: a crash or a kill. It is cleared and the words run again. A job with
// no output is no crash: start() makes the output before the job runs, and only a clear under way has taken it. A claim
// with no job process yet is dead once the caller that claimed it is gone without starting it.
// The process is checked before the files: a job writes its result and then ends, so a job seen ended has its result
// there already; checked the other way, a job that ended between the two checks read as a crash.
function isDead(paths) {
  const job = readJson(paths.job);
  if (job === null) return false;
  if (job.pid === undefined) {
    // Read again once the claimer is seen gone: it may have started the job and named it just before it ended.
    return job.claimer !== undefined && !isAlive(job.claimer) && readJson(paths.job)?.pid === undefined && !existsSync(paths.done);
  }
  return !isAlive(job.pid) && !existsSync(paths.done) && existsSync(paths.out);
}

// The last live waiter to collect clears the job; one still waiting reads the same result after it. Null when another
// caller cleared the result while it was read.
export function collect(paths) {
  const [done, stdout, stderr] = [paths.done, paths.out, paths.err].map(readOrNull);
  if (done === null || stdout === null || stderr === null) return null;
  const code = Number.parseInt(done, 10);
  const result = { code: Number.isInteger(code) ? code : 1, stdout, stderr };
  rmSync(paths.waiter(process.pid), { force: true });
  if (!waiterPids(paths).some(isAlive)) clear(paths);
  return result;
}

const stillRunning = (words, id, startedAt) => ({
  code: STILL_RUNNING_EXIT,
  stdout: "",
  stderr: `pb: ${STILL_RUNNING}: pb ${words.join(" ")} (job ${id}, started ${new Date(startedAt).toISOString()}). Nothing was lost: run the same command again to wait for it.\n`,
});

function stopJobOnSignal(paths) {
  const stopping = FORWARDED_SIGNALS.map((signal) => [signal, () => {
    const pid = readJson(paths.job)?.pid;
    if (pid !== undefined) {
      try {
        process.kill(pid, signal);
      } catch {
        // Already gone.
      }
    }
    clear(paths);
    process.exit(128 + constants.signals[signal]);
  }]);
  const leaving = LEFT_RUNNING_SIGNALS.map((signal) => [signal, () => {
    rmSync(paths.waiter(process.pid), { force: true });
    process.exit(128 + constants.signals[signal]);
  }]);
  const handlers = [...stopping, ...leaving];
  for (const [signal, handler] of handlers) process.once(signal, handler);
  return () => {
    for (const [signal, handler] of handlers) process.off(signal, handler);
  };
}

// Starts the job unless one is there, and marks this caller as one of its waiters.
function attach({ cli, words, paths, head }) {
  // A clear may have taken the emptied folder.
  mkdirSync(paths.dir, { recursive: true });
  if (!existsSync(paths.job) && claim(paths, { words, head, startedAt: Date.now(), claimer: process.pid })) start({ cli, words, paths, head });
  writeFileSync(paths.waiter(process.pid), "");
}

// Runs `words` as a job, or attaches to the one already running, and returns { code, stdout, stderr } to print. pause is
// the wait between polls; a test passes its own to change the job's state at each poll instead of after a fixed time.
export async function runAsJob({ cli, root, words, scope, head, waitMs = DEFAULT_WAIT_MS, pause = () => sleep(POLL_MS) }) {
  mkdirSync(jobsDirOf(root), { recursive: true });
  const paths = jobPaths(root, words, scope);
  if (existsSync(paths.done) && !collectable(paths, head)) clear(paths);
  if (isDead(paths)) clear(paths);
  attach({ cli, words, paths, head });
  const stopForwarding = stopJobOnSignal(paths);
  try {
    const startedAt = readJson(paths.job)?.startedAt ?? Date.now();
    const until = Date.now() + waitMs;
    for (;;) {
      const result = existsSync(paths.done) ? collect(paths) : null;
      if (result !== null) return result;
      // The last waiter collected and cleared the job before this caller's mark was there: a new run, as a later call is.
      if (!existsSync(paths.job)) {
        attach({ cli, words, paths, head });
        continue;
      }
      if (isDead(paths)) {
        clear(paths);
        return { code: 1, stdout: "", stderr: `pb: unexpected failure: the job for pb ${words.join(" ")} ended without a result. Run the same command again.\n` };
      }
      if (Date.now() >= until) {
        rmSync(paths.waiter(process.pid), { force: true });
        return stillRunning(words, paths.id, startedAt);
      }
      await pause();
    }
  } finally {
    stopForwarding();
  }
}

// In the job's own process: the exit code lands in the done file, which is what a caller waits for.
// A folder gone by then (its caller cleared the job) has nobody to read the code: nothing is written, and the exit stays clean.
// endState, when it gives a string, is the tree the job left (HEAD and working tree), kept beside the code for collectable.
export function recordJobExit(donePath, endState = () => null) {
  process.on("exit", (code) => {
    try {
      const end = endState();
      if (typeof end === "string") writeFileSync(donePath.replace(/\.done$/, ".end"), end);
      // Written aside and renamed, so a caller never reads a half-written code.
      writeFileSync(`${donePath}.tmp`, String(code ?? process.exitCode ?? 0));
      renameSync(`${donePath}.tmp`, donePath);
    } catch {
      // No caller waits on a removed folder.
    }
  });
}

// The job's own settings, read once at its start and taken out of the environment, so nothing the job starts (the suite,
// a pb those tests run, a lint command) acts as this job. Returns the done path, or null when this process is no job.
export function takeJobEnv(env = process.env) {
  const done = env[JOB_ENV];
  delete env[JOB_ENV];
  return typeof done === "string" && done !== "" ? done : null;
}
