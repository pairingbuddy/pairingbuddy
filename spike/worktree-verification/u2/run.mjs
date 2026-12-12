#!/usr/bin/env node
// Spike 115e u2: run smoke S6 unchanged and watch the sample repo's root checkout around it.
//
//   node spike/worktree-verification/u2/run.mjs <record-dir outside the plugin> [budget]
//
// The unit's run_command (node ../../tests/smoke/s6.mjs ... from u2) points one level short of the repo root, and S6
// can outlast a 10-minute shell, so this starts itself detached as a worker, and the worker:
// - starts tests/smoke/s6.mjs --budget-usd <budget> --record-dir <record-dir> --recording spike-115e-u2-s6
// - snapshots the root (branch, HEAD, status, worktree list) as soon as S6's sample repo has its remote, before claude runs
// - snapshots it again after S6 exits, lists the worktrees and the gh shim's pr create calls, and copies the evidence
//   (recorder files, stream, each worktree's run ledger and artifacts, the root's unit record) into ./recordings
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../..");
const OUT = join(HERE, "recordings");
const RECORDING = "spike-115e-u2-s6";
const [recordArg, budgetArg = "6", mode] = process.argv.slice(2);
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
const git = (dir, ...args) => {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
  } catch (e) {
    return `ERROR: ${String(e.stderr ?? e.message).trim()}`;
  }
};
const sh = (...args) => git(repo, ...args);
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

const s6 = spawn(process.execPath, ["tests/smoke/s6.mjs", "--budget-usd", budgetArg, "--record-dir", record, "--recording", RECORDING], { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] });
let stdout = "";
let stderr = "";
s6.stdout.on("data", (d) => (stdout += d));
s6.stderr.on("data", (d) => (stderr += d));

let before = null;
const poll = setInterval(() => {
  if (before !== null) return;
  if (!existsSync(join(repo, ".git"))) return;
  if (!sh("remote").includes("origin")) return;
  before = snapshot();
  console.log("before", JSON.stringify(before));
}, 50);

const code = await new Promise((done) => s6.on("close", done));
clearInterval(poll);
const after = snapshot();

// Every linked worktree git knows of, with its branch, HEAD and status, and whether it sits under <repo>/worktrees/.
const worktrees = sh("worktree", "list", "--porcelain")
  .split("\n\n")
  .map((block) => Object.fromEntries(block.split("\n").map((line) => [line.split(" ")[0], line.slice(line.indexOf(" ") + 1)])))
  .filter(({ worktree }) => worktree && resolve(worktree) !== resolve(repo))
  .map(({ worktree, HEAD, branch }) => ({ path: worktree, underWorktrees: relative(join(repo, "worktrees"), worktree).split("/")[0] !== "..", branch, head: HEAD, status: git(worktree, "status", "--porcelain=v1", "--untracked-files=all"), log: git(worktree, "log", "--format=%h %s", "-8") }));

// The gh shim's own log, wherever S6 made it under the record dir.
const shimDirs = readdirSync(record).filter((name) => name.startsWith("pb-gh-shim-"));
const ghCalls = shimDirs.flatMap((name) => {
  const log = join(record, name, "gh.log");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
});
const flag = (argv, f) => argv.flatMap((a, i) => (a === f ? [argv[i + 1]] : []))[0] ?? null;
const prCreates = ghCalls.filter(({ argv }) => argv[0] === "pr" && argv[1] === "create").map(({ argv }) => ({ head: flag(argv, "--head"), base: flag(argv, "--base"), draft: argv.includes("--draft"), argv }));

// Unit end removes a clean worktree, so also every path under <repo>/worktrees/ the stream named.
const stream = existsSync(join(record, "stream.jsonl")) ? readFileSync(join(record, "stream.jsonl"), "utf8") : "";
const worktreePathsSeen = [...new Set(stream.match(new RegExp(`${join(repo, "worktrees").replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+`, "g")) ?? [])];

const lastJson =stdout.trim().split("\n").find((line) => line.startsWith("{")) ?? null;
const result = { exitCode: code, s6: lastJson ? JSON.parse(lastJson) : null, s6Tail: stdout.trim().split("\n").at(-1), stderrTail: stderr.slice(-4000), before, after, worktrees, worktreePathsSeen, worktreesOnDisk: existsSync(join(repo, "worktrees")) ? readdirSync(join(repo, "worktrees"), { recursive: true }).filter((p) => p.split("/").length <= 2) : null, prCreates, ghCalls: ghCalls.map(({ argv }) => argv.slice(0, 2).join(" ")), record };
writeFileSync(join(OUT, "result.json"), JSON.stringify(result, null, 2));

// Evidence: the recorder's files, the stream, the root's unit record, and each worktree's run ledger and artifacts.
const recDir = join(REPO_ROOT, "tests", "smoke", "recordings", RECORDING);
if (existsSync(recDir)) cpSync(recDir, join(OUT, "recorder"), { recursive: true });
if (existsSync(join(record, "stream.jsonl"))) cpSync(join(record, "stream.jsonl"), join(OUT, "stream.jsonl"));
if (existsSync(join(repo, ".pairingbuddy", "run", "unit.json"))) cpSync(join(repo, ".pairingbuddy", "run", "unit.json"), join(OUT, "root-unit.json"));
for (const [i, { path }] of worktrees.entries()) {
  const run = join(path, ".pairingbuddy", "run");
  if (!existsSync(run)) continue;
  for (const name of readdirSync(run)) {
    const from = join(run, name);
    if (statSync(from).isFile() && name.endsWith(".json")) cpSync(from, join(OUT, `worktree-${i}-run`, name));
  }
  const task = join(run, "task");
  if (existsSync(join(task, "ledger.json"))) cpSync(join(task, "ledger.json"), join(OUT, `worktree-${i}-run`, "task", "ledger.json"));
  if (existsSync(join(task, "artifacts"))) cpSync(join(task, "artifacts"), join(OUT, `worktree-${i}-run`, "task", "artifacts"), { recursive: true });
}
console.log("done", code);
