// Scenario: the human stops the run at the next clean point, and a restart leaves no ghost stage. Under auto the Stop hook
// blocks every turn end while work can move, so without pb human pause the human could only kill the session mid-stage.
// And a stage's workflow runs inside the Claude Code process: after a restart, a stage still marked running belongs to a
// process that is gone, and pb reruns it at once instead of after 30 minutes of silence. Pure rules first, then one wiring
// test each.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, updateLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { HARD, routeOf, pausedOver, stageGhostAt } from "../../shared-node/auto-route.mjs";
import { isGoOn, limitHold, pauseStands } from "../../shared-node/pause.mjs";
import { limitIn, resetTimeIn, watchGate } from "../../shared-node/watch.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

// ---------- pure rules ----------

test("a pause is a hold only the human lifts", () => {
  assert.equal(routeOf({ kind: "paused" }), HARD);
});

test("a paused run with nothing running waits on the human and says how to go on", () => {
  const run = pausedOver({ running: false, action: "Start the workflow pairingbuddy:code-tdd", humanHolds: false, nothingCanGoOn: false }, { at: "2026-12-14T10:00:00.000Z" });

  assert.equal(run.paused, true);
  assert.equal(run.humanHolds, true);
  assert.equal(run.nothingCanGoOn, true);
  assert.match(run.action, /paused by you/i);
  assert.match(run.action, /goes on when they say go on/);
  assert.doesNotMatch(run.action, /pairingbuddy:code-tdd/, "no next stage is named while paused");
});

test("a paused run whose stage is still running lets that stage finish first", () => {
  const before = { running: true, action: "Stage code-tdd is active on run 1. Wait for its workflow.", humanHolds: false, nothingCanGoOn: false };
  const run = pausedOver(before, { at: "2026-12-14T10:00:00.000Z" });

  assert.equal(run.paused, true);
  assert.equal(run.running, true);
  assert.equal(run.action, before.action);
});

test("a run with no pause is left as it is", () => {
  const before = { running: false, action: "x", humanHolds: false };
  assert.equal(pausedOver(before, null), before);
});

const STAGE = { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1, startedAt: "2026-12-14T09:00:00.000Z" };
const LEDGER = { stage: STAGE, stop: null };

test("a running stage started before its session's latest start belongs to a process that is gone", () => {
  assert.equal(stageGhostAt(LEDGER, "2026-12-14T09:30:00.000Z"), true);
});

test("a stage started after its session's latest start is the live process's own", () => {
  assert.equal(stageGhostAt(LEDGER, "2026-12-14T08:30:00.000Z"), false);
});

test("a stage is not judged a ghost without a recorded run, a start time, a session start, or while stopped", () => {
  assert.equal(stageGhostAt({ ...LEDGER, stage: { ...STAGE, runId: null } }, "2026-12-14T09:30:00.000Z"), false);
  assert.equal(stageGhostAt({ ...LEDGER, stage: { ...STAGE, startedAt: null } }, "2026-12-14T09:30:00.000Z"), false);
  assert.equal(stageGhostAt(LEDGER, null), false);
  assert.equal(stageGhostAt({ ...LEDGER, stop: { code: "x" } }, "2026-12-14T09:30:00.000Z"), false);
  assert.equal(stageGhostAt({ ...LEDGER, stage: { ...STAGE, status: "done" } }, "2026-12-14T09:30:00.000Z"), false);
});

test("the watcher ends on a pause before it starts a session, and on nothing to do", () => {
  assert.equal(watchGate({ action: "x", paused: true, nothingCanGoOn: true }), "paused");
  assert.equal(watchGate({ action: "x", nothingCanGoOn: true }), "done");
  assert.equal(watchGate({ action: "x", nothingCanGoOn: false }), "run");
});

// pb changed under the session: only a restart mends it, and the watcher's headless resume is that restart (SessionStart
// records the new build), so it runs the session again instead of ending on a wait for the human.
test("the watcher resumes a session that runs an older pb: the resume loads the new build", () => {
  assert.equal(watchGate({ action: "x", pbChanged: true, humanHolds: true, nothingCanGoOn: true }), "run");
});

test("only a bare go-on from the human lifts the pause", () => {
  for (const said of ["go on", "Go on.", "  continue ", "resume", "keep going!", "carry on"]) assert.equal(isGoOn(said), true, said);
  for (const said of ["don't go on", "go on with the review later", "pause", "", undefined]) assert.equal(isGoOn(said), false, String(said));
});

// A usage limit is nobody's failure. Live 2026-12-19: all 18 agent calls of a safety net came back "usage limit; resets
// Dec 21", and pb spent a try on it. No try is counted, and the run holds as a pause does until the reset.
const NOW = new Date(2026, 11, 19, 17, 42).getTime();

test("Claude Code's usage and rate limit words are a limit, with the reset time they name", () => {
  assert.deepEqual(limitIn("You've hit your weekly limit · resets Dec 21 at 8am (Europe/Stockholm)", NOW), { resetAt: new Date(2026, 11, 21, 8, 0).toISOString() });
  assert.deepEqual(limitIn("usage limit; resets 3am", NOW), { resetAt: new Date(2026, 11, 20, 3, 0).toISOString() });
  assert.deepEqual(limitIn("API Error: rate limit exceeded", NOW), { resetAt: null });
  assert.equal(resetTimeIn("resets Jan 2 at 9am", new Date(2026, 11, 30).getTime()), new Date(2027, 0, 2, 9, 0).toISOString());
  for (const text of ["API Error: 500 Internal Server Error", "the counter resets every hour", "", undefined]) assert.equal(limitIn(text, NOW), null, String(text));
});

test("a limit's hold ends on its own at the reset, or with the human when no time was given, and says which", () => {
  const timed = { at: null, ...limitHold({ resetAt: "2026-12-21T07:00:00.000Z" }) };
  assert.equal(pauseStands(timed, Date.parse("2026-12-21T06:59:00.000Z")), true);
  assert.equal(pauseStands(timed, Date.parse("2026-12-21T07:00:00.000Z")), false);
  assert.match(pausedOver({ running: false, action: "x" }, timed).action, /usage limit reached; resumes after 2026-12-21T07:00:00.000Z/);

  const open = { at: null, ...limitHold({ resetAt: null }) };
  assert.equal(pauseStands(open, Date.parse("2030-01-01T00:00:00.000Z")), true);
  assert.match(pausedOver({ running: false, action: "x" }, open).action, /usage limit reached; say go on to go on/);
});

// ---------- wiring ----------

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG_TEXT = '{"runners":{}}\n';
const SESSION = "pause-session";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } }).trim();

const DONE_TDD = { name: "code-tdd", status: "done", runId: "wf_tdd", attempt: 1, startedAt: "2026-12-14T09:00:00.000Z" };

function makeRepo(over = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "human-pause-")));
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
    stage: DONE_TDD, stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, DONE_TDD], gates: { "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null, ...over,
  });
  return { dir, taskDir, ledgerPath: join(taskDir, "ledger.json") };
}

const cleanEnv = (extra = {}) => {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, ...env } = process.env;
  return { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", ...extra };
};

function pb(repo, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, env: cleanEnv(), encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

const status = (repo) => {
  const out = pb(repo, "status", "--action", "--json");
  assert.equal(out.code, 0, out.stderr);
  return pbJson(out.stdout);
};

function hook(name, repo, payload, extraEnv = {}) {
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", name)], { cwd: repo.dir, env: cleanEnv(extraEnv), input: JSON.stringify({ cwd: repo.dir, session_id: SESSION, permission_mode: "auto", ...payload }), encoding: "utf8" });
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

test("pb human pause stops the run at its next clean point, the Stop hook lets the turn end, and pb human resume lifts it", () => {
  const repo = makeRepo();
  assert.notEqual(status(repo).paused, true);

  const paused = pb(repo, "human", "pause");
  assert.equal(paused.code, 0, paused.stderr);
  const said = status(repo);
  assert.equal(said.paused, true);
  assert.equal(said.nothingCanGoOn, true);
  assert.match(said.action, /paused by you/i);
  assert.notEqual(hook("stop.mjs", repo, { hook_event_name: "Stop", stop_hook_active: true })?.decision, "block");

  const resumed = pb(repo, "human", "resume");
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.notEqual(status(repo).paused, true);
});

test("the gate refuses a stage start while paused", () => {
  const repo = makeRepo();
  pb(repo, "human", "pause");

  const out = hook("gate-boot.mjs", repo, { hook_event_name: "PreToolUse", tool_name: "Workflow", tool_input: { name: "pairingbuddy:code-safety-net", args: { attempt: 1, pluginRoot: ROOT } } });

  assert.equal(out?.hookSpecificOutput?.permissionDecision, "deny", JSON.stringify(out));
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /paused/i);
});

test("the session itself cannot pause or resume: those are the human's", () => {
  const repo = makeRepo();
  for (const verb of ["pause", "resume"]) {
    const out = hook("gate-boot.mjs", repo, { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: `node ${CLI} human ${verb}` } });
    assert.equal(out?.hookSpecificOutput?.permissionDecision, "deny", verb);
  }
});

test("the human saying go on lifts the pause; the watcher's own go on never does", () => {
  const repo = makeRepo();
  pb(repo, "human", "pause");

  hook("prompt-resume.mjs", repo, { hook_event_name: "UserPromptSubmit", prompt: "go on" }, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" });
  assert.equal(status(repo).paused, true, "claude -p's prompt is the watcher's, not the human's");

  hook("prompt-resume.mjs", repo, { hook_event_name: "UserPromptSubmit", prompt: "go on" });
  assert.notEqual(status(repo).paused, true);
});

test("hooks.json runs the go-on hook on every prompt", () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks.UserPromptSubmit.flatMap((entry) => entry.hooks.map((h) => h.command));
  assert.ok(hooks.some((command) => command.endsWith("hooks/prompt-resume.mjs")), JSON.stringify(hooks));
});

test("pb human watch starts no session while paused and ends saying so", () => {
  const repo = makeRepo();
  pb(repo, "human", "pause");
  const bin = join(repo.dir, "fake-claude.mjs");
  writeFileSync(bin, `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(join(repo.dir, "calls.log"))}, "x\\n");\n`);

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--session", SESSION], { cwd: repo.dir, env: cleanEnv({ PB_CLAUDE_BIN: `${process.execPath} ${bin}`, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8" });

  assert.equal(out.status, 0, out.stderr);
  assert.equal(existsSync(join(repo.dir, "calls.log")), false);
  assert.equal(pbJson(out.stdout).result, "paused");
});

test("after a restart, a stage the earlier process left running is dead at once and run again", () => {
  const repo = makeRepo();
  const active = { ...DONE_TDD, status: "active", startedAt: new Date(Date.now() - 60_000).toISOString() };
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: active, stages: [ledger.stages[0], active] }));
  assert.match(status(repo).action, /Wait for its workflow/, "before the restart the stage is running");

  hook("session-start.mjs", repo, { hook_event_name: "SessionStart", source: "resume" });

  const said = status(repo);
  assert.match(said.action, /stage fail/);
  assert.equal(said.nothingCanGoOn, false);
});

test("a compaction is no restart: the running stage stays running", () => {
  const repo = makeRepo();
  const active = { ...DONE_TDD, status: "active", startedAt: new Date(Date.now() - 60_000).toISOString() };
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: active, stages: [ledger.stages[0], active] }));

  hook("session-start.mjs", repo, { hook_event_name: "SessionStart", source: "compact" });

  assert.match(status(repo).action, /Wait for its workflow/);
});

test("a stage whose agent calls hit the usage limit spends no try, and the run holds until the reset", () => {
  const repo = makeRepo();
  const transcriptDir = join(repo.dir, "wf_net");
  mkdirSync(transcriptDir);
  const refused = { type: "assistant", timestamp: new Date().toISOString(), isApiErrorMessage: true, message: { content: [{ type: "text", text: "You've hit your session limit · resets 3am (Europe/Stockholm)" }] } };
  writeFileSync(join(transcriptDir, "agent-a1.jsonl"), `${JSON.stringify({ type: "user", message: { content: "Run" } })}\n${JSON.stringify(refused)}\n`);
  const active = { name: "code-safety-net", status: "active", runId: "wf_net", transcriptDir, attempt: 1, startedAt: new Date().toISOString() };
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: active, stages: [...ledger.stages, active] }));

  const failed = pb(repo, "stage", "fail");

  assert.equal(failed.code, 0, failed.stderr);
  assert.match(pbJson(failed.stdout).held, /^usage limit reached; resumes after /);
  assert.equal(readLedger(repo.ledgerPath).stopsCleared?.["code-safety-net"] ?? 0, 0, "no try is counted");
  const held = status(repo);
  assert.equal(held.paused, true);
  assert.match(held.action, /usage limit reached; resumes after/);

  const pausePath = join(repo.dir, ".pairingbuddy", "paused.json");
  writeFileSync(pausePath, JSON.stringify({ ...JSON.parse(readFileSync(pausePath, "utf8")), until: new Date(Date.now() - 60_000).toISOString() }));
  assert.notEqual(status(repo).paused, true, "past the reset, the run goes on by itself");
});
