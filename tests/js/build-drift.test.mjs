// Scenario: the plugin checkout moves while a Claude Code session runs. The session keeps the workflows, the mod and the
// hooks it loaded at its start, while every pb call reads the new CLI, so a stage could run half on one build and half on
// the other. SessionStart records the build the session loaded; a stage start on another build is refused, the run
// holds like a human pause, and the views say "pb changed under this session (old → new). Run /restart (...), then go on." Every message that asks for
// a restart uses the one shared line (RESTART_FIX), which also names the way round Remote Control, since Claude Code
// refuses /restart while Remote Control is connected.
// Pure rules first, then one wiring test of the stage-start refusal.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { HARD, routeOf } from "../../shared-node/auto-route.mjs";
import { RESTART_ALERT, RESTART_FIX, RESTART_HEAD, buildDrift, driftAsk, driftOver, driftWhy, restartFirstWords, shortBuild, withBuildDrift } from "../../shared-node/build-drift.mjs";
import { noteBuildDrift, readDriftMarker, recordSessionBuild, sessionBuildOf } from "../../shared-node/session-build.mjs";
import { waitingText } from "../../shared-node/glance.mjs";
import { plainName } from "../../shared-node/plain-names.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const OLD = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEW = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

// ---------- pure rules ----------

test("the same build, or a build pb cannot name, is no drift", () => {
  assert.equal(buildDrift({ loaded: OLD, running: OLD }), null);
  assert.equal(buildDrift({ loaded: null, running: NEW }), null, "a session started before pb recorded builds is not judged");
  assert.equal(buildDrift({ loaded: OLD, running: null }), null);
  assert.equal(buildDrift({ loaded: OLD, running: OLD, workflow: OLD }), null);
});

test("the CLI on another build than the session loaded, or than the workflow was built from, is a drift", () => {
  assert.deepEqual(buildDrift({ loaded: OLD, running: NEW }), { from: OLD, to: NEW });
  assert.deepEqual(buildDrift({ loaded: null, running: NEW, workflow: OLD }), { from: OLD, to: NEW });
  assert.deepEqual(buildDrift({ loaded: NEW, running: NEW, workflow: OLD }), { from: OLD, to: NEW });
});

const SHARED_RESTART = "Run /restart (if Remote Control is connected, disconnect it first, or exit Claude Code, start it again in this folder and run /resume), then go on.";

test("the restart line names the way round Remote Control, which refuses /restart", () => {
  assert.equal(RESTART_FIX, SHARED_RESTART);
});

test("the stop names both builds short and says how to go on, within fixed bounds", () => {
  assert.equal(driftWhy({ from: OLD, to: NEW }), "pb changed under this session (1111111 → 2222222)");
  assert.equal(shortBuild(`files-${"c".repeat(40)}`), "files-ccccccc");
  assert.ok(driftWhy({ from: "x".repeat(500), to: "y".repeat(500) }).length <= 80, "the head line stays short");
  const long = driftAsk({ from: "x".repeat(500), to: "y".repeat(500) });
  assert.ok(long.length <= driftAsk({ from: OLD, to: NEW }).length + 20, "the ask has a fixed length whatever the builds are named");
});

// Every message pb gives that asks for a restart (the status action, the gate's refusal, the pane's and band's fix) says
// it in the shared line, and no source spells /restart anywhere else, so a new message cannot drift from it.
const SOURCE_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const sourcesUnder = (dir) => readdirSync(join(SOURCE_ROOT, dir), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.(mjs|js|ts|tsx|sh)$/.test(entry.name) && !/\.test\./.test(entry.name))
  .map((entry) => join(entry.parentPath, entry.name))
  .filter((path) => !/\/(node_modules|testing|fixtures)\//.test(path));

test("no source spells the restart line except the shared constants", () => {
  const spelled = ["shared-node", "cli", "hooks", "mod"].flatMap(sourcesUnder).filter((path) => readFileSync(path, "utf8").includes("/restart"));
  assert.deepEqual(spelled.map((path) => path.slice(SOURCE_ROOT.length + 1)), ["shared-node/build-drift.mjs"]);
  assert.equal(readFileSync(join(SOURCE_ROOT, "shared-node", "build-drift.mjs"), "utf8").split("/restart").length - 1, 2, "build-drift.mjs spells it twice: RESTART_FIX and the refusal of a start (restartFirstWords)");
});

// The views say the restart from the marker alone, so every surface that compares the session's build with the one on
// disk goes through session-build.mjs, whose checks leave it: none compares the builds on its own.
test("only session-build.mjs compares the session's loaded build, so every drift any hook sees leaves the marker", () => {
  const comparing = ["shared-node", "cli", "hooks", "mod", "workflows-src"].flatMap(sourcesUnder).filter((path) => /\b(buildDrift|sessionBuildOf)\(/.test(readFileSync(path, "utf8")));
  assert.deepEqual(comparing.map((path) => path.slice(SOURCE_ROOT.length + 1)).sort(), ["shared-node/build-drift.mjs", "shared-node/session-build.mjs"]);
});

test("the views read a drift marker as a stop with the restart as its fix", () => {
  const marker = { from: OLD, to: NEW, at: "2026-12-18T10:00:00.000Z" };
  const ledger = withBuildDrift({ stage: { name: "code-tdd" }, stop: null }, marker);

  assert.equal(ledger.stop.code, "pb-changed");
  assert.equal(ledger.stop.fix, `fix: ${SHARED_RESTART}`);
  assert.equal(waitingText(ledger), "pb changed under this session (1111111 → 2222222)");
  assert.equal(plainName("pb-changed"), "pb changed under this session");
  assert.equal(withBuildDrift({ stop: null }, null).stop, null, "no marker, no stop");
});

// The restart must not be lost in a wall of text: the session leads its reply with the alert line, on its own, and says
// at most one short line more.
const ALERT = `⚠ Restart needed: ${SHARED_RESTART}`;
function assertAsksTheAlert(text) {
  assert.ok(text.startsWith(`Start your reply with this exact line, on its own: "${ALERT}"`), text);
  assert.match(text, /at most one more short line/);
  assert.match(text, /nothing was lost or pushed/i);
}

test("the alert line is the restart line behind one warning head", () => {
  assert.equal(RESTART_ALERT, ALERT);
  assert.equal(RESTART_HEAD, "⚠ restart needed");
});

test("the views' restart stop leads with the restart head", () => {
  assert.equal(withBuildDrift({ stop: null }, { from: OLD, to: NEW }).stop.head, RESTART_HEAD);
});

test("a drift holds the run for the human like a pause, and names the restart as the only step, a stage running or not", () => {
  const marker = { from: OLD, to: NEW };
  assert.equal(routeOf({ kind: "pb-changed" }), HARD);

  const held = driftOver({ running: false, action: "Start the workflow pairingbuddy:code-tdd", humanHolds: false, nothingCanGoOn: false }, marker);
  assert.equal(held.pbChanged, true);
  assert.equal(held.humanHolds, true);
  assert.equal(held.nothingCanGoOn, true);
  assertAsksTheAlert(held.action);
  assert.doesNotMatch(held.action, /pairingbuddy:code-tdd/);

  const running = { running: true, action: "Wait for its workflow.", humanHolds: false };
  const whileRunning = driftOver(running, marker);
  assertAsksTheAlert(whileRunning.action);
  assert.equal(whileRunning.running, true, "the stage still shows as running");
  assert.equal(whileRunning.nothingCanGoOn, true);
  assert.equal(driftOver(running, null), running);
});

test("a session's build is kept by its id, and a check with no drift clears the marker", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "build-drift-")));
  mkdirSync(join(root, ".pairingbuddy"));
  recordSessionBuild("drift-pure", OLD);
  assert.equal(sessionBuildOf("drift-pure"), OLD);
  assert.equal(sessionBuildOf("../escape"), null);

  assert.deepEqual(noteBuildDrift(root, "drift-pure", () => NEW), { from: OLD, to: NEW });
  assert.equal(readDriftMarker(root).to, NEW);

  recordSessionBuild("drift-pure", NEW);
  assert.equal(noteBuildDrift(root, "drift-pure", () => NEW), null);
  assert.equal(readDriftMarker(root), null);
  rmSync(root, { recursive: true, force: true });
});

// ---------- wiring ----------

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG_TEXT = '{"runners":{}}\n';
const SESSION = "drift-session";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } }).trim();

const DONE_TDD = { name: "code-tdd", status: "done", runId: "wf_tdd", attempt: 1, startedAt: "2026-12-14T09:00:00.000Z" };

function makeRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "build-drift-")));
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
    stop: null, needsHuman: null,
  });
  return { dir };
}

const envOn = (build) => {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, ...env } = process.env;
  return { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", PB_BUILD: build };
};

function hook(name, repo, payload, build) {
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", name)], { cwd: repo.dir, env: envOn(build), input: JSON.stringify({ cwd: repo.dir, session_id: SESSION, permission_mode: "auto", ...payload }), encoding: "utf8" });
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

const status = (repo, build) => {
  const out = spawnSync(process.execPath, [CLI, "status", "--action", "--json"], { cwd: repo.dir, env: envOn(build), encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  return pbJson(out.stdout);
};

const startStage = (repo, build) => hook("gate-boot.mjs", repo, { hook_event_name: "PreToolUse", tool_name: "Workflow", tool_input: { name: "pairingbuddy:code-safety-net", args: { attempt: 1, pluginRoot: ROOT } } }, build);

test("a stage start on another build than the session loaded is refused, the run holds, and a restart on the new build goes on", () => {
  const repo = makeRepo();
  hook("session-start.mjs", repo, { hook_event_name: "SessionStart", source: "startup" }, OLD);

  const refused = startStage(repo, NEW);
  assert.equal(refused?.hookSpecificOutput?.permissionDecision, "deny", JSON.stringify(refused));
  assert.equal(refused.hookSpecificOutput.permissionDecisionReason, restartFirstWords({ from: OLD, to: NEW }));
  const held = status(repo, NEW);
  assert.equal(held.nothingCanGoOn, true);
  assertAsksTheAlert(held.action);

  hook("session-start.mjs", repo, { hook_event_name: "SessionStart", source: "resume" }, NEW);
  assert.doesNotMatch(status(repo, NEW).action ?? "", /restart/);
  assert.doesNotMatch(JSON.stringify(startStage(repo, NEW)), /pb changed|pb was updated/, "the gate judges the stage start on its own rules again");
});
