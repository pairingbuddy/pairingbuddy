// Scenario: never-stop. Under auto the session never ends a turn, waits or asks the human while any work can move
// (shared-node/auto-route.mjs). pb status --action names the automatic route for every hold; the Stop hook blocks the turn
// end while a route stands and lets it end only when nothing can go on; AskUserQuestion is denied while work can move. Real
// CLI and real hooks, on a repo with an open unit and a run under the auto policy.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, updateLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { CYCLE_LIMIT, LOOP_LIMIT, STAGE_TRIES } from "../../shared-node/auto-route.mjs";
import { LOOP_FILE, stateFingerprint } from "../../shared-node/auto-loop.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG_TEXT = '{"runners":{}}\n';
const SESSION = "night-session";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } }).trim();

const STAGES = [{ name: "code-scenarios", status: "done", attempt: 1 }];
const ACTIVE_TDD = { name: "code-tdd", status: "active", runId: "wf_tdd", attempt: 1, startedAt: null };

// A repo with one commit, an open unit and a run under auto whose code-tdd stage is active.
function makeRepo(over = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "never-stop-")));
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
    stop: null, needsHuman: null, ...over,
  });
  return { dir, taskDir, ledgerPath: join(taskDir, "ledger.json") };
}

const STEP_FAILED = { reason: "step-failed: a step of the stage failed past its retries", seq: 1, code: "step-failed" };

const cleanEnv = () => {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, ...env } = process.env;
  return { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "" };
};

function pb(repo, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, env: cleanEnv(), encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, json: () => pbJson(result.stdout) };
}

const status = (repo) => {
  const out = pb(repo, "status", "--action", "--json");
  assert.equal(out.code, 0, out.stderr);
  return out.json();
};

function hook(name, repo, payload) {
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", name)], { cwd: repo.dir, env: cleanEnv(), input: JSON.stringify({ cwd: repo.dir, session_id: SESSION, permission_mode: "auto", ...payload }), encoding: "utf8" });
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

const stopHook = (repo, active = true) => hook("stop.mjs", repo, { hook_event_name: "Stop", stop_hook_active: active });
const ask = (repo) => hook("gate-boot.mjs", repo, { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Go on?", header: "Go on", multiSelect: false, options: [{ label: "yes", description: "y" }, { label: "no", description: "n" }] }] } });

test("a stage stopped by pb's own process is cleared and run again under auto, never left for the human", () => {
  const repo = makeRepo({ stop: STEP_FAILED });

  const said = status(repo);

  assert.match(said.action, /stage fail/);
  assert.doesNotMatch(said.action, /go no further/);
  assert.equal(said.nothingCanGoOn, false);
});

test("a stop on the stage's last try is set aside, never cleared for a rerun, and pb takes it up again later as its own failure", () => {
  const repo = makeRepo({ stop: STEP_FAILED, stopsCleared: { "code-tdd": STAGE_TRIES - 1 } });

  const said = status(repo);
  assert.equal(said.nothingCanGoOn, false);
  assert.match(said.action, /unit park/);
  assert.doesNotMatch(said.action, /stage fail/);
  assert.equal(pb(repo, "unit", "park").code, 0);

  const after = status(repo);
  assert.match(after.action, /tries it once more, with a note on what went wrong/, JSON.stringify(after));
});

test("the loop guard catches a cycle between states, which never repeats one state in a row", () => {
  const repo = makeRepo({ stop: STEP_FAILED });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", LOOP_FILE), JSON.stringify({ fingerprint: "another state", count: 0, statusCount: 0, history: Array(CYCLE_LIMIT).fill(stateFingerprint(repo.dir)), head: "", sinceHead: 0 }));

  const said = status(repo);

  assert.doesNotMatch(said.action, /stage fail/, "a cycle is no step to take again");
  assert.match(said.action, /unit park|\/pb-questions/);
});

test("pb stage fail counts the stops it clears, per stage", () => {
  const repo = makeRepo({ stop: STEP_FAILED });

  assert.equal(pb(repo, "stage", "fail").code, 0);

  assert.deepEqual(readLedger(repo.ledgerPath).stopsCleared, { "code-tdd": 1 });
});

test("a pb crash is cleared by pb stage fail and the step runs again under auto", () => {
  const repo = makeRepo({ stage: { ...ACTIVE_TDD, status: "done" }, stages: [...STAGES, { ...ACTIVE_TDD, status: "done" }] });
  writeFileSync(join(repo.taskDir, "crash.json"), JSON.stringify({ verb: "task end", message: "TypeError: x is undefined", at: new Date().toISOString() }));

  const said = status(repo);
  assert.match(said.action, /stage fail/);
  assert.equal(pb(repo, "stage", "fail").code, 0, "stage fail clears a crash with no stage active");

  assert.equal(existsSync(join(repo.taskDir, "crash.json")), false);
});

test("the Stop hook blocks the turn's end while a route stands, every time, until the same state repeats past the loop limit", () => {
  const repo = makeRepo({ stop: STEP_FAILED });

  const told = [];
  for (let i = 0; i < LOOP_LIMIT + 2; i += 1) told.push(stopHook(repo));

  for (const said of told.slice(0, LOOP_LIMIT - 1)) {
    assert.equal(said?.decision, "block", JSON.stringify(told));
    assert.match(said.reason, /stage fail/);
  }
  assert.equal(told.at(-1), null, "a step that never moves the run is taken for a loop: the unit is set aside, and with nothing else the turn may end");
  assert.equal(status(repo).nothingCanGoOn, true);
});

test("the Stop hook blocks even a fresh turn under auto while a route stands", () => {
  const repo = makeRepo({ stop: STEP_FAILED });

  assert.equal(stopHook(repo, false)?.decision, "block");
});

test("AskUserQuestion is denied under auto while work can move, with pb's next step", () => {
  const repo = makeRepo({ stop: STEP_FAILED });

  const said = ask(repo);

  assert.equal(said?.hookSpecificOutput?.permissionDecision, "deny");
  assert.match(said.hookSpecificOutput.permissionDecisionReason, /stage fail/);
});

test("AskUserQuestion is not denied for that when nothing can go on", () => {
  const repo = makeRepo({ stop: { reason: "human-stopped: the human stopped it", seq: 1, code: "human-stopped" } });

  const said = ask(repo);

  assert.doesNotMatch(said?.hookSpecificOutput?.permissionDecisionReason ?? "", /work can move/);
});

test("pb unit park puts away what the run left uncommitted, under a rollback ref, and leaves the tree clean", () => {
  const repo = makeRepo({ stop: { reason: "tests-red: still red", seq: 1, code: "tests-red" } });
  writeFileSync(join(repo.dir, "src.mjs"), "the run's half-done edit\n");

  const parked = pb(repo, "unit", "park");

  assert.equal(parked.code, 0, parked.stderr);
  assert.equal(git(repo.dir, "status", "--porcelain"), "");
  const refs = git(repo.dir, "for-each-ref", "--format=%(refname)", "refs/pairingbuddy/");
  assert.match(refs, /rollback\/park\//);
});

test("the human's own uncommitted changes are never moved, and never what the run waits on", () => {
  const repo = makeRepo({ stop: { reason: "blocked: waits", seq: 1, code: "blocked" } });
  writeFileSync(join(repo.dir, "notes.txt"), "the human's own\n");
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, tree: { at: { "notes.txt": "x" } } }));

  const said = status(repo);

  assert.doesNotMatch(said.action, /notes\.txt/);
  assert.equal(readFileSync(join(repo.dir, "notes.txt"), "utf8"), "the human's own\n");
});
