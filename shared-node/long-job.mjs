// A long pb verb runs as a detached job, so the Bash call that started it can be cut off without losing the run: a
// workflow's runner is stopped at its 10-minute cap (exit 143) or sooner with no output (exit 144), while the suite goes on.
// The job is keyed by the verb's words and the stage attempt. A caller with the same words attaches to a running job or
// collects a finished one it has not collected yet, so the suite runs once however often the runner comes back. A caller
// waits within a bound below the runner's cap, then says the job is still running (STILL_RUNNING_EXIT), and the workflow
// runs the same command again.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// EX_TEMPFAIL: try again later.
export const STILL_RUNNING_EXIT = 75;
export const STILL_RUNNING = "still running";
// Below the runner's 600000 ms Bash timeout, so a caller always prints before it is cut off.
export const DEFAULT_WAIT_MS = 540_000;
// A finished job nobody collected is a cut-off caller's result for this long; older, the words are run again.
export const UNCOLLECTED_MS = 30 * 60_000;
// A collected job still serves a caller that was waiting on it at the same time for this long, then the words run anew.
export const SHARED_MS = 60_000;
const POLL_MS = 100;
// Set in the job's own process, so the job runs the verb itself and never starts another job.
export const JOB_ENV = "PB_JOB_DONE";

const FLAGGED_TEST = new Set(["--full", "--baseline"]);

// The verbs that run a suite and so can take longer than a Bash call is allowed.
export function isLongVerb(name, args) {
  if (name === "test") return args.length === 1 && FLAGGED_TEST.has(args[0]);
  return name === "tdd recheck" || name === "checkpoint" || name === "stage finish";
}

const jobsDirOf = (root) => join(root, ".pairingbuddy", "run", "jobs");

function jobPaths(root, words, scope) {
  const id = createHash("sha256").update(JSON.stringify({ words, scope })).digest("hex").slice(0, 16);
  const base = join(jobsDirOf(root), id);
  return { id, job: `${base}.json`, out: `${base}.out`, err: `${base}.err`, done: `${base}.done` };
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

function clear(paths) {
  for (const path of [paths.done, paths.out, paths.err, paths.job]) rmSync(path, { force: true });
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

function start({ root, cli, words, paths, head }) {
  const out = openSync(paths.out, "w");
  const err = openSync(paths.err, "w");
  try {
    const child = spawn(process.execPath, [cli, ...words], {
      cwd: process.cwd(), detached: true, stdio: ["ignore", out, err], env: { ...process.env, [JOB_ENV]: paths.done },
    });
    child.unref();
    writeFileSync(paths.job, JSON.stringify({ pid: child.pid, words, head, startedAt: Date.now(), root }));
  } finally {
    closeSync(out);
    closeSync(err);
  }
}

// A finished job is collected when it is fresh and, for a suite run, ran on the HEAD the caller is at.
function collectable(paths, head) {
  if (!existsSync(paths.done)) return false;
  const job = readJson(paths.job);
  const age = Date.now() - statSync(paths.done).mtimeMs;
  const shared = job?.collectedAt === undefined || Date.now() - job.collectedAt < SHARED_MS;
  return job !== null && shared && age < UNCOLLECTED_MS && (job.head === null || head === null || job.head === head);
}

// A job file whose process is gone with no result: a crash or a kill. It is cleared and the words run again.
function isDead(paths) {
  if (existsSync(paths.done)) return false;
  const job = readJson(paths.job);
  if (job === null) return false;
  return job.pid !== undefined && !isAlive(job.pid);
}

// The result stays a moment after it is collected, for a caller that waited on the same job.
function collect(paths) {
  const code = Number.parseInt(readFileSync(paths.done, "utf8"), 10);
  const result = { code: Number.isInteger(code) ? code : 1, stdout: readFileSync(paths.out, "utf8"), stderr: readFileSync(paths.err, "utf8") };
  const job = readJson(paths.job);
  if (job !== null && job.collectedAt === undefined) writeFileSync(paths.job, JSON.stringify({ ...job, collectedAt: Date.now() }));
  return result;
}

const stillRunning = (words, id, startedAt) => ({
  code: STILL_RUNNING_EXIT,
  stdout: "",
  stderr: `pb: ${STILL_RUNNING}: pb ${words.join(" ")} (job ${id}, started ${new Date(startedAt).toISOString()}). Nothing was lost: run the same command again to wait for it.\n`,
});

// Runs `words` as a job, or attaches to the one already running, and returns { code, stdout, stderr } to print.
export async function runAsJob({ root, cli, words, scope, head, waitMs = DEFAULT_WAIT_MS }) {
  mkdirSync(jobsDirOf(root), { recursive: true });
  const paths = jobPaths(root, words, scope);
  if (existsSync(paths.done) && !collectable(paths, head)) clear(paths);
  if (isDead(paths)) clear(paths);
  if (!existsSync(paths.job) && claim(paths, { words, head, startedAt: Date.now(), root })) start({ root, cli, words, paths, head });
  const startedAt = readJson(paths.job)?.startedAt ?? Date.now();
  const until = Date.now() + waitMs;
  for (;;) {
    if (existsSync(paths.done)) return collect(paths);
    if (isDead(paths)) {
      clear(paths);
      return { code: 1, stdout: "", stderr: `pb: unexpected failure: the job for pb ${words.join(" ")} ended without a result. Run the same command again.\n` };
    }
    if (Date.now() >= until) return stillRunning(words, paths.id, startedAt);
    await sleep(POLL_MS);
  }
}

// In the job's own process: the exit code lands in the done file, which is what a caller waits for.
export function recordJobExit(donePath) {
  process.on("exit", (code) => {
    // Written aside and renamed, so a caller never reads a half-written code.
    writeFileSync(`${donePath}.tmp`, String(code ?? process.exitCode ?? 0));
    renameSync(`${donePath}.tmp`, donePath);
  });
}
