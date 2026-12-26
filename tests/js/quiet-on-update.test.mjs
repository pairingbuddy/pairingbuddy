// Scenario: the pb build on disk moves while a session runs under auto. The session must go quiet so the human can
// restart it: pb starts nothing new. Every start the hooks see (a stage workflow, a pb agent, a stage's args read, and the
// pb calls that open or take up work: run open, unit switch, plan next and the rest) is refused with one line naming the
// restart, read-only pb calls still run, pb status --action names the restart as the only step, a stage that finished or
// was killed is not launched again, and the Stop hook never pushes the session on while the build differs.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { RESTART_FIX, restartFirstWords } from "../../shared-node/build-drift.mjs";
import { startsWork } from "../../shared-node/quiet-on-update.mjs";
import { readDriftMarker } from "../../shared-node/session-build.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const OLD = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEW = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const REFUSAL = `pb was updated (1111111 → 2222222): /restart first. ${RESTART_FIX}`;

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG_TEXT = '{"runners":{}}\n';
const DONE_TDD = { name: "code-tdd", status: "done", runId: "wf_tdd", attempt: 1, startedAt: "2026-12-14T09:00:00.000Z" };

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } }).trim();

let sessions = 0;
// A repo pb works in. run: a unit with a run whose next step is the next stage, owned by the session; else no run open.
function makeRepo({ run = true } = {}) {
  sessions += 1;
  const session = `quiet-on-update-${sessions}`;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "quiet-on-update-")));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "feat/x");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "src.mjs"), "seed\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  mkdirSync(join(dir, ".pairingbuddy"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  if (run) {
    const taskDir = join(dir, ".pairingbuddy", "run", "task");
    mkdirSync(join(taskDir, "artifacts"), { recursive: true });
    writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", branch: "feat/x", base: "main", baseSha: git(dir, "rev-parse", "HEAD"), tasks: [], commits: [] }));
    writeLedger(join(taskDir, "ledger.json"), {
      v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
      owner: { sessionId: session, lastSeen: new Date().toISOString() }, task: "Task 9: Rounding", plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
      policy: { mode: "auto", source: "permission_mode" }, tree: { at: {} },
      stage: DONE_TDD, stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, DONE_TDD], gates: { "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
      stop: null, needsHuman: null,
    });
  }
  return { dir, session };
}

const envOn = (build) => {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, ...env } = process.env;
  return { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", PB_BUILD: build };
};

function hook(name, repo, payload, build) {
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", name)], { cwd: repo.dir, env: envOn(build), input: JSON.stringify({ cwd: repo.dir, session_id: repo.session, permission_mode: "auto", ...payload }), encoding: "utf8" });
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

const startOn = (repo, build) => hook("session-start.mjs", repo, { hook_event_name: "SessionStart", source: "startup" }, build);
const preTool = (repo, build, payload) => hook("gate-boot.mjs", repo, { hook_event_name: "PreToolUse", ...payload }, build);
const denialOf = (out) => (out?.hookSpecificOutput?.permissionDecision === "deny" ? out.hookSpecificOutput.permissionDecisionReason : null);

const bash = (command, extra = {}) => ({ tool_name: "Bash", tool_input: { command }, ...extra });
const pb = (words) => `node ${CLI} ${words}`;
const stageCall = { tool_name: "Workflow", tool_input: { name: "pairingbuddy:intake", args: { attempt: 1, pluginRoot: ROOT } } };
const agentCall = { tool_name: "Agent", tool_input: { subagent_type: "pairingbuddy:implement-code", prompt: "x", description: "x" } };

function status(repo, build) {
  const out = spawnSync(process.execPath, [CLI, "status", "--action", "--json"], { cwd: repo.dir, env: envOn(build), encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  return pbJson(out.stdout);
}

// ---------- the words ----------

test("the refusal is one line: both builds short, /restart first, then the shared restart line", () => {
  assert.equal(restartFirstWords({ from: OLD, to: NEW }), REFUSAL);
  assert.doesNotMatch(REFUSAL, /\n/);
});

// ---------- what counts as starting something ----------

test("a pb stage workflow, a pb agent and the pb calls that open or take up work start something", () => {
  for (const payload of [
    stageCall,
    agentCall,
    bash(pb("run open --kind code")),
    bash(pb("unit switch p-1")),
    bash(pb("unit open --type feature --slug x")),
    bash(pb("plan next docs/plan.md")),
    bash(pb("run retask")),
    bash(pb("unit rework T1a 'more'")),
    bash(pb("publish")),
    bash(`cd /some/repo && ${pb("plan next")}`),
    bash(".pairingbuddy/bin/pb run open --kind code"),
  ]) {
    assert.equal(startsWork(payload), true, JSON.stringify(payload.tool_input));
  }
});

test("read-only pb calls, other tools, other workflows and calls inside a running stage start nothing", () => {
  for (const payload of [
    bash(pb("status --action --json")),
    bash(pb("status")),
    bash(pb("stage report")),
    bash(pb("plan list")),
    bash(pb("plan next --dry-run")),
    bash(pb("question add --text 'why'")),
    bash("git status"),
    bash(pb("checkpoint --step red"), { agent_id: "a1", agent_type: "pairingbuddy:runner" }),
    { ...agentCall, agent_id: "a1", agent_type: "pairingbuddy:code-tdd" },
    { tool_name: "Agent", tool_input: { subagent_type: "general-purpose", prompt: "x", description: "x" } },
    { tool_name: "Workflow", tool_input: { name: "my-own-workflow" } },
    { tool_name: "Read", tool_input: { file_path: "/x" } },
  ]) {
    assert.equal(startsWork(payload), false, JSON.stringify(payload.tool_input));
  }
});

// ---------- the gate refuses every start ----------

test("in a run on a newer build, a stage start, a pb agent and a pb start call are each refused with the restart line", () => {
  const repo = makeRepo();
  startOn(repo, OLD);

  for (const payload of [stageCall, agentCall, bash(pb("unit switch p-1")), bash(pb("plan next"))]) {
    assert.equal(denialOf(preTool(repo, NEW, payload)), REFUSAL, JSON.stringify(payload.tool_input));
  }
});

test("with no run open on a newer build, run open, unit switch and plan next are refused with the restart line", () => {
  const repo = makeRepo({ run: false });
  startOn(repo, OLD);

  for (const words of ["run open --kind code", "unit switch p-1", "plan next"]) {
    assert.equal(denialOf(preTool(repo, NEW, bash(pb(words)))), REFUSAL, words);
  }
  assert.equal(denialOf(preTool(repo, NEW, stageCall)), REFUSAL, "a stage workflow with no run is refused the same way");
});

test("read-only pb calls still run on a newer build", () => {
  for (const repo of [makeRepo(), makeRepo({ run: false })]) {
    startOn(repo, OLD);
    for (const words of ["status --action --json", "plan list"]) {
      assert.equal(denialOf(preTool(repo, NEW, bash(pb(words)))), null, words);
    }
  }
});

test("on the build the session loaded, nothing is refused for a restart", () => {
  const repo = makeRepo({ run: false });
  startOn(repo, OLD);

  assert.doesNotMatch(JSON.stringify(preTool(repo, OLD, bash(pb("run open --kind code")))), /restart first/);
});

test("a session whose build pb never recorded is not judged", () => {
  const repo = makeRepo({ run: false });

  assert.doesNotMatch(JSON.stringify(preTool(repo, NEW, bash(pb("run open --kind code")))), /restart first/);
});

// ---------- status names the restart, and only it ----------

test("a refusal leaves the marker, so pb status --action names the restart as the only step, with no run open too", () => {
  for (const repo of [makeRepo(), makeRepo({ run: false })]) {
    startOn(repo, OLD);
    preTool(repo, NEW, bash(pb("plan next")));
    assert.equal(readDriftMarker(repo.dir)?.to, NEW);

    const named = status(repo, NEW);
    assert.match(named.action, /restart/i);
    assert.doesNotMatch(named.action, /plan next|unit switch|pairingbuddy:code/);
    assert.equal(named.nothingCanGoOn, true);
    assert.equal(named.pbChanged, true);
  }
});

test("a stage still running on a newer build: status names the restart, not the wait", () => {
  const repo = makeRepo();
  startOn(repo, OLD);
  // The stage started on the loaded build, before pb moved.
  assert.equal(denialOf(preTool(repo, OLD, stageCall)), null);

  const named = status(repo, NEW);
  assert.match(named.action, /restart/i, JSON.stringify(named));
  assert.doesNotMatch(named.action, /wait/i);
  assert.equal(named.nothingCanGoOn, true);
});

// ---------- a stage's args read ----------

test("a stage's args read on a newer build hands no args, so a stage launched anyway does not start", () => {
  const repo = makeRepo();
  startOn(repo, OLD);

  const out = hook("runner-return.mjs", repo, { hook_event_name: "PreToolUse", tool_name: "StructuredOutput", agent_id: "a1", agent_type: "pairingbuddy:runner", tool_input: { pb_key: "intake.runner.args.r1.a1", summary: "" } }, NEW);
  const returned = out?.hookSpecificOutput?.updatedInput;

  assert.ok(returned, JSON.stringify(out));
  assert.equal(returned.pb_docs.some((doc) => doc?.args !== undefined), false, JSON.stringify(returned));
  assert.ok(returned.cli_output.includes(REFUSAL), returned.cli_output);
  assert.notEqual(returned.cli_exit_code, 0);
});

// ---------- a denied start is not retried ----------

test("a pb start denied on a newer build is not handed back for a retry", () => {
  const repo = makeRepo();
  startOn(repo, OLD);

  const out = hook("workflow-failed.mjs", repo, { hook_event_name: "PermissionDenied", ...stageCall }, NEW);

  assert.equal(out?.hookSpecificOutput?.retry, undefined, JSON.stringify(out));
  assert.equal(hook("workflow-failed.mjs", repo, { hook_event_name: "PermissionDenied", ...stageCall }, OLD)?.hookSpecificOutput?.retry, true, "on the loaded build it is retried as before");
});

test("a pb step denied on a newer build leaves the drift marker the views read", () => {
  const repo = makeRepo();
  startOn(repo, OLD);

  hook("workflow-failed.mjs", repo, { hook_event_name: "PermissionDenied", ...stageCall }, NEW);

  assert.equal(readDriftMarker(repo.dir)?.to, NEW);
});

// ---------- the Stop hook lets the session go quiet ----------

const stopOn = (repo, build, payload = {}) => hook("stop.mjs", repo, { hook_event_name: "Stop", stop_hook_active: false, ...payload }, build);

test("every stop on a newer build lets the turn end: after the notice, after a finished background stage, after a killed one", () => {
  const repo = makeRepo();
  startOn(repo, OLD);
  assert.equal(stopOn(repo, NEW)?.decision, undefined, "the first stop tells the restart and ends the turn");

  for (let woke = 0; woke < 4; woke += 1) {
    const told = stopOn(repo, NEW, { stop_hook_active: woke % 2 === 1 });
    assert.equal(told?.decision, undefined, JSON.stringify(told));
  }
  assert.equal(stopOn(repo, NEW, { permission_mode: "default" })?.decision, undefined, "a session with a human is not pushed on either");
});
