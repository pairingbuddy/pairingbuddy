#!/usr/bin/env node
// Spike 115e u1: run smoke S2 unchanged and watch the sample repo's root checkout around it.
//
//   node spike/worktree-verification/u1/run.mjs <record-dir outside the plugin> [budget]
//
// It starts itself detached as a worker (S2 can outlast a 10-minute shell), and the worker:
// - starts tests/smoke/s2.mjs --budget-usd <budget> --record-dir <record-dir> --recording spike-115e-u1-s2
// - snapshots the root (branch, HEAD, status, worktree list) as soon as S2's sample repo exists, before claude runs
// - snapshots it again after S2 exits, finds every worktree path the run named, and copies the evidence into ./recordings
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../..");
const OUT = join(HERE, "recordings");
const RECORDING = "spike-115e-u1-s2";
const [recordArg, budgetArg = "3", mode] = process.argv.slice(2);
if (!recordArg) throw new Error("usage: run.mjs <record-dir> [budget]");
const record = resolve(recordArg);
mkdirSync(OUT, { recursive: true });

if (mode !== "--worker") {
  const log = openSync(join(OUT, "worker.log"), "w");
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), record, budgetArg, "--worker"], { detached: true, stdio: ["ignore", log, log], cwd: REPO_ROOT });
  child.unref();
  console.log(JSON.stringify({ started: child.pid, log: join(OUT, "worker.log"), record }));
  process.exit(0);
}

const repo = join(record, "repo");
const sh = (...args) => {
  try {
    return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
  } catch (e) {
    return `ERROR: ${String(e.stderr ?? e.message).trim()}`;
  }
};
const snapshot = () => ({
  at: new Date().toISOString(),
  branch: sh("branch", "--show-current"),
  head: sh("rev-parse", "HEAD"),
  tree: sh("rev-parse", "HEAD^{tree}"),
  status: sh("status", "--porcelain=v1", "--untracked-files=all"),
  statusIgnored: sh("status", "--porcelain=v1", "--ignored", "--untracked-files=all"),
  branches: sh("branch", "-a", "-vv"),
  worktrees: sh("worktree", "list", "--porcelain"),
  gitignore: existsSync(join(repo, ".gitignore")) ? readFileSync(join(repo, ".gitignore"), "utf8") : null,
  log: sh("log", "--all", "--format=%h %D %s"),
});

const s2 = spawn(process.execPath, ["tests/smoke/s2.mjs", "--budget-usd", budgetArg, "--record-dir", record, "--recording", RECORDING], { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] });
let stdout = "";
let stderr = "";
s2.stdout.on("data", (d) => (stdout += d));
s2.stderr.on("data", (d) => (stderr += d));

let before = null;
const poll = setInterval(() => {
  if (before !== null) return;
  if (!existsSync(join(repo, ".git"))) return;
  const remote = sh("remote");
  if (!remote.includes("origin")) return;
  before = snapshot();
  console.log("before", JSON.stringify(before));
}, 50);

const code = await new Promise((done) => s2.on("close", done));
clearInterval(poll);
const after = snapshot();

// Every path the run named under a worktrees folder, from the stream and the recorder's files.
const streamPath = join(record, "stream.jsonl");
const stream = existsSync(streamPath) ? readFileSync(streamPath, "utf8") : "";
const worktreePaths = [...new Set(stream.match(/[^"'\s\\]*\/worktrees\/[A-Za-z0-9._-]+/g) ?? [])];
const worktreesDir = join(repo, "worktrees");
const worktreesOnDisk = existsSync(worktreesDir) ? readdirSync(worktreesDir) : null;

const lastLine = stdout.trim().split("\n").find((line) => line.startsWith("{")) ?? null;
const result = { exitCode: code, s2: lastLine ? JSON.parse(lastLine) : null, s2Tail: stdout.trim().split("\n").at(-1), stderrTail: stderr.slice(-4000), before, after, worktreePaths, worktreesOnDisk, record };
writeFileSync(join(OUT, "result.json"), JSON.stringify(result, null, 2));
const recDir = join(REPO_ROOT, "tests", "smoke", "recordings", RECORDING);
if (existsSync(recDir)) cpSync(recDir, join(OUT, "recorder"), { recursive: true });
if (existsSync(streamPath)) cpSync(streamPath, join(OUT, "stream.jsonl"));
console.log("done", code);
