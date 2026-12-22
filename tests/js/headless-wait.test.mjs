// Scenario: headless-wait. Under claude -p a stage runs as a background Workflow and the main turn ends while it runs.
// claude -p waits for background work, but by default stops it 10 minutes after the last turn and drops its result
// (Claude Code docs, headless "Background tasks at exit"). A stage runs 20 to 60 minutes, so every long stage under
// pb human watch was killed and redone. Every place pb starts claude -p sets CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0, and
// the Stop hook lets a turn end as a wait while pb's own background work is still running.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { runSolo } from "./solo-script-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG_TEXT = '{"runners":{}}\n';
const SESSION = "headless-session";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } }).trim();

const STAGES = [{ name: "code-scenarios", status: "done", attempt: 1 }];
const ACTIVE_TDD = { name: "code-tdd", status: "active", runId: "wf_tdd", attempt: 1, startedAt: null };

function makeRepo(over = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "headless-wait-")));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "feat/x");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "src.mjs"), "seed\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", branch: "feat/x", base: "main", baseSha: git(dir, "rev-parse", "HEAD"), tasks: [], commits: [] }));
  writeLedger(join(taskDir, "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: SESSION, lastSeen: new Date().toISOString() }, task: "Task 9: Rounding", plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" }, tree: { at: {} },
    stage: ACTIVE_TDD, stages: [...STAGES, ACTIVE_TDD], gates: { "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: { reason: "step-failed: x", seq: 1, code: "step-failed" }, needsHuman: null, ...over,
  });
  return { dir, taskDir, ledgerPath: join(taskDir, "ledger.json") };
}

const cleanEnv = (extra = {}) => {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: _c, ...env } = process.env;
  return { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", ...extra };
};

// A claude that records its argv and the env it was given, then leaves the run on the human's own stop, so nothing can go on.
function fakeClaude(repo) {
  const bin = join(repo.dir, "fake-claude.mjs");
  writeFileSync(bin, `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { updateLedger } from ${JSON.stringify(join(ROOT, "shared-node", "ledger.mjs"))};
appendFileSync(join(process.cwd(), ".pairingbuddy", "claude-calls.log"), JSON.stringify({ argv: process.argv.slice(2), ceiling: process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS ?? null, kept: process.env.HEADLESS_WAIT_KEPT ?? null }) + "\\n");
updateLedger(join(process.cwd(), ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, stop: { reason: "human-stopped: the human stopped it", seq: ledger.seq + 1, code: "human-stopped" } }));
`);
  return bin;
}

// A claude whose runs move nothing (no commit, no ledger write), every other one ending on an outage; past 20 calls it leaves the run on the human's own
// stop, so a watch that never stops on its own still ends.
function stallingClaude(repo) {
  const bin = join(repo.dir, "stalling-claude.mjs");
  writeFileSync(bin, `#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { updateLedger } from ${JSON.stringify(join(ROOT, "shared-node", "ledger.mjs"))};
const count = join(process.cwd(), ".pairingbuddy", "calls");
const n = (existsSync(count) ? Number(readFileSync(count, "utf8")) : 0) + 1;
writeFileSync(count, String(n));
// A scratch file the run's state changes with, so the loop guard sees no same step told: only the watch's own cap counts.
writeFileSync(join(process.cwd(), "scratch-" + n + ".txt"), "");
if (n % 2 === 0) writeFileSync(join(process.cwd(), ".pairingbuddy", "run", "stop-failure.json"), JSON.stringify({ error: "overloaded", at: new Date().toISOString() }));
if (n > 20) updateLedger(join(process.cwd(), ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, stop: { reason: "human-stopped: x", seq: ledger.seq + 1, code: "human-stopped" } }));
`);
  return bin;
}

const calls = (repo) => readFileSync(join(repo.dir, ".pairingbuddy", "claude-calls.log"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));

function watch(repo, extra = {}) {
  const bin = fakeClaude(repo);
  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--session", SESSION], { cwd: repo.dir, env: cleanEnv({ PB_CLAUDE_BIN: `${process.execPath} ${bin}`, PB_WATCH_SLEEP_SCALE: "0", ...extra }), encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr + out.stdout);
  return calls(repo);
}

test("pb human watch runs claude -p with no cap on the wait for background work, so a long stage is not stopped at 10 minutes", () => {
  const [call] = watch(makeRepo());

  assert.equal(call.ceiling, "0");
});

test("pb human watch keeps the human's own env for the session and replaces a wait cap they set", () => {
  const [call] = watch(makeRepo(), { HEADLESS_WAIT_KEPT: "yes", CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "600000" });

  assert.equal(call.kept, "yes");
  assert.equal(call.ceiling, "0");
});

test("pb human watch stops after its cap of stalled runs even when outages come between them", async () => {
  const { STALL_AFTER: MAX_STALLED_RUNS } = await import("../../shared-node/limits.mjs");
  const repo = makeRepo();
  const bin = stallingClaude(repo);

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--session", SESSION], { cwd: repo.dir, env: cleanEnv({ PB_CLAUDE_BIN: `${process.execPath} ${bin}`, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8" });

  assert.notEqual(out.status, 0, out.stdout);
  assert.match(out.stdout + out.stderr, new RegExp(`${MAX_STALLED_RUNS} times in a row with work left and nothing moved`));
  assert.equal(Number(readFileSync(join(repo.dir, ".pairingbuddy", "calls"), "utf8")), 2 * MAX_STALLED_RUNS - 1);
});

// The Stop hook as Claude Code calls it, with the in-flight background tasks it passes (hooks reference, Stop input).
function stopHook(repo, backgroundTasks, payload = {}) {
  const input = { hook_event_name: "Stop", cwd: repo.dir, session_id: SESSION, permission_mode: "auto", stop_hook_active: true, background_tasks: backgroundTasks, session_crons: [], ...payload };
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", "stop.mjs")], { cwd: repo.dir, env: cleanEnv(), input: JSON.stringify(input), encoding: "utf8" });
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

const PB_WORKFLOW = { id: "w1", type: "workflow", status: "running", description: "code-tdd", name: "pairingbuddy:code-tdd" };

test("under auto, a turn that ends while a pb workflow runs in the background is a wait: the Stop hook does not block it", () => {
  const repo = makeRepo();
  assert.equal(stopHook(repo, [])?.decision, "block", "with nothing in flight the stop is pb's to route");

  assert.equal(stopHook(repo, [PB_WORKFLOW]), null);
});

test("a shell running pb's own CLI in the background (a full suite, a job) is a wait too", () => {
  const repo = makeRepo();

  assert.equal(stopHook(repo, [{ id: "s1", type: "shell", status: "running", description: "full suite", command: `node ${CLI} test --full` }]), null);
});

test("background work that is not pb's never holds the run: a log tail or a monitor may never end, so the hook still routes", () => {
  const repo = makeRepo();
  const others = [
    { id: "s2", type: "shell", status: "running", description: "tail", command: "tail -f /var/log/system.log" },
    { id: "m1", type: "monitor", status: "running", description: "watch" },
    { id: "w2", type: "workflow", status: "running", description: "other", name: "someone-else:review" },
  ];

  assert.equal(stopHook(repo, others)?.decision, "block");
});

test("a pb workflow Claude Code lists as ended holds nothing", () => {
  const repo = makeRepo();

  assert.equal(stopHook(repo, [{ ...PB_WORKFLOW, status: "completed" }])?.decision, "block");
});

test("with a human, a turn that ends while a pb workflow runs is a wait as well: the hook tells nothing until it returns", () => {
  const repo = makeRepo();
  const human = { permission_mode: "default", stop_hook_active: false };
  assert.equal(stopHook(repo, [], human)?.decision, "block", "with nothing in flight the stop is told once");

  assert.equal(stopHook(makeRepo(), [PB_WORKFLOW], human), null);
});

test("a background_tasks field that is missing or not a list holds nothing", async () => {
  const { pbWorkInFlight } = await import("../../shared-node/background-wait.mjs");

  assert.deepEqual(pbWorkInFlight(undefined), []);
  assert.deepEqual(pbWorkInFlight("x"), []);
  assert.deepEqual(pbWorkInFlight([null, 3, PB_WORKFLOW]), [PB_WORKFLOW]);
});

test("Solo Buddy's claude -p runs with no cap on the wait for background work too", () => {
  const { log } = runSolo({
    stubs: ({ calls }) => ({ claude: `echo "ceiling=\${CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS:-unset}" >> ${calls}\nexit 0` }),
    env: { CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "600000" },
  });

  assert.match(log, /^ceiling=0$/m);
});

test("the smoke runs' claude -p env lifts the wait cap, after dropping the caller's CLAUDE settings", async () => {
  const { cleanEnv: smokeEnv } = await import("../smoke/claude-run.mjs");

  assert.equal(smokeEnv({ PATH: "/bin", CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "600000" }).CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS, "0");
});

// A file that starts claude itself: spawn("claude", ...), a "claude", "-p" argv, a shell line that runs claude, or the
// watcher's PB_CLAUDE_BIN. claude plugin test is not a session, so it does not count.
const LAUNCH = /spawn(?:Sync)?\(\s*["']claude["'](?!,\s*\[\s*["']plugin)|["']claude["'],\s*["']-p["']|^\s*claude\s+["$]|PB_CLAUDE_BIN/m;
const SOURCE_DIRS = ["cli", "shared-node", "hooks", "scripts", "workflows", "mod", "tests/smoke"];

function sourceFiles(dir) {
  const full = join(ROOT, dir);
  return readdirSync(full).flatMap((name) => {
    const path = join(full, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sourceFiles(join(dir, name));
    return /\.(mjs|js|ts|tsx|py|sh)$/.test(name) && !/(\.test\.|^test_)/.test(name) ? [join(dir, name)] : [];
  });
}

test("every place pb starts claude headless lifts the wait cap on background work", () => {
  const launchers = SOURCE_DIRS.flatMap(sourceFiles).filter((file) => LAUNCH.test(readFileSync(join(ROOT, file), "utf8")));
  for (const known of ["cli/pb.mjs", "scripts/solo-buddy.sh", "tests/smoke/claude-run.mjs", "tests/smoke/runner.py"]) assert.ok(launchers.includes(known), `${known} is found as a launcher`);

  const uncapped = launchers.filter((file) => !/CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS|HEADLESS_ENV|headlessEnv/.test(readFileSync(join(ROOT, file), "utf8")));

  assert.deepEqual(uncapped, []);
});
