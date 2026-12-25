import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { deliver, readInbox, readRecords } from "../../shared-node/control-session.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";
import { sha256 } from "./tap-fixture.mjs";

// Rework of T15: on a drifted pb build the Stop hook ends the turn before it takes the control inbox,
// so a routed task or answer stays in the inbox for the restarted session.

const OLD = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEW = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CONFIG_TEXT = '{"runners":{}}\n';

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const tempDir = (prefix) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
};

// A session with its own home (so its own control inbox) and a run it owns, so it has a run root.
function sessionWithRun(session) {
  const dir = tempDir("stop-drift-repo-");
  const home = tempDir("stop-drift-home-");
  execFileSync("git", ["init", "-q", "-b", "feat/x"], { cwd: dir });
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  const stage = { name: "code-tdd", status: "done", runId: "wf_tdd", attempt: 1, startedAt: "2026-12-14T09:00:00.000Z" };
  writeLedger(join(taskDir, "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: session, lastSeen: new Date().toISOString() }, task: "Task 9: Rounding", plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" }, tree: { at: {} },
    stage, stages: [stage], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null,
  });
  return { dir, home, session, inboxDir: join(home, ".pairingbuddy", "control", "inbox") };
}

function hook(name, at, build, payload) {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, ...env } = process.env;
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", name)], {
    cwd: at.dir,
    env: { ...env, HOME: at.home, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", PB_BUILD: build },
    input: JSON.stringify({ cwd: at.dir, session_id: at.session, permission_mode: "default", ...payload }),
    encoding: "utf8",
  });
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

// SessionStart records the loaded build and takes the inbox itself, so entries are delivered only after it.
const startOn = (at, build) => hook("session-start.mjs", at, build, { hook_event_name: "SessionStart", source: "startup" });
const stopOn = (at, build) => hook("stop.mjs", at, build, { hook_event_name: "Stop", stop_hook_active: false });

test("drifted build with a routed task and a routed answer leaves both in the inbox and does not block", () => {
  const at = sessionWithRun("stop-drift-task-and-answer");
  startOn(at, OLD);
  deliver({
    inboxDir: at.inboxDir,
    deliveries: [
      { session_id: at.session, task: "Task 10: Totals" },
      { session_id: at.session, text: "Use the second design" },
    ],
  });

  const told = stopOn(at, NEW);

  assert.equal(told?.decision, undefined, JSON.stringify(told));
  assert.deepEqual(readInbox({ inboxDir: at.inboxDir, session_id: at.session }), [{ task: "Task 10: Totals" }, { text: "Use the second design" }]);
});

test("drifted build with no run root leaves a routed task in the inbox and does not block", () => {
  const dir = tempDir("stop-drift-norun-repo-");
  const home = tempDir("stop-drift-norun-home-");
  execFileSync("git", ["init", "-q", "-b", "feat/x"], { cwd: dir });
  const at = { dir, home, session: "stop-drift-no-run-root", inboxDir: join(home, ".pairingbuddy", "control", "inbox") };
  startOn(at, OLD);
  deliver({ inboxDir: at.inboxDir, deliveries: [{ session_id: at.session, task: "Task 10: Totals" }] });

  const told = stopOn(at, NEW);

  assert.equal(told?.decision, undefined, JSON.stringify(told));
  assert.deepEqual(readInbox({ inboxDir: at.inboxDir, session_id: at.session }), [{ task: "Task 10: Totals" }]);
});

test("drifted build with nothing routed announces the session as done", () => {
  const at = sessionWithRun("stop-drift-announces-done");
  startOn(at, OLD);

  stopOn(at, NEW);

  const records = readRecords({ dir: join(at.home, ".pairingbuddy", "control", "records") });
  assert.equal(records.find((record) => record.session_id === at.session)?.state, "done", JSON.stringify(records));
});

test("drifted build after the restart is told leaves a later routed task in the inbox and does not block", () => {
  const at = sessionWithRun("stop-drift-already-told");
  startOn(at, OLD);
  const first = stopOn(at, NEW);
  assert.match(String(first?.systemMessage), /pb was updated/, JSON.stringify(first));
  deliver({ inboxDir: at.inboxDir, deliveries: [{ session_id: at.session, task: "Task 10: Totals" }] });

  const later = stopOn(at, NEW);

  assert.equal(later?.decision, undefined, JSON.stringify(later));
  assert.deepEqual(readInbox({ inboxDir: at.inboxDir, session_id: at.session }), [{ task: "Task 10: Totals" }]);
});

test("self-hosted unit base with newer pb code tells the restart and leaves a routed task in the inbox", () => {
  const at = sessionWithRun("stop-drift-self-hosted");
  const git = (...args) => String(execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: at.dir, encoding: "utf8" })).trim();
  const commit = (path, text) => {
    mkdirSync(join(at.dir, path, ".."), { recursive: true });
    writeFileSync(join(at.dir, path), text);
    git("add", path);
    git("commit", "-q", "-m", path);
    return git("rev-parse", "HEAD");
  };
  // The run's repo is pb's own, and its unstacked unit base holds pb code the running build lacks.
  const running = commit(".claude-plugin/plugin.json", '{"name":"pairingbuddy"}\n');
  const base = commit("hooks/newer.mjs", "export {};\n");
  writeFileSync(join(at.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ baseSha: base }));
  startOn(at, running);
  deliver({ inboxDir: at.inboxDir, deliveries: [{ session_id: at.session, task: "Task 10: Totals" }] });

  const told = stopOn(at, running);

  assert.equal(told?.decision, undefined, JSON.stringify(told));
  assert.match(String(told?.systemMessage), /move the pinned copy/, JSON.stringify(told));
  assert.deepEqual(readInbox({ inboxDir: at.inboxDir, session_id: at.session }), [{ task: "Task 10: Totals" }]);
});

test("drifted session holding a routed entry is not announced done", () => {
  const at = sessionWithRun("stop-drift-held-not-done");
  startOn(at, OLD);
  deliver({ inboxDir: at.inboxDir, deliveries: [{ session_id: at.session, task: "Task 10: Totals" }] });

  stopOn(at, NEW);

  const records = readRecords({ dir: join(at.home, ".pairingbuddy", "control", "records") });
  assert.notEqual(records.find((record) => record.session_id === at.session)?.state, "done", JSON.stringify(records));
});

test("drifted session holding a routed entry beside an unreadable inbox line is not announced done", () => {
  const at = sessionWithRun("stop-drift-held-bad-line");
  startOn(at, OLD);
  deliver({ inboxDir: at.inboxDir, deliveries: [{ session_id: at.session, task: "Task 10: Totals" }] });
  appendFileSync(join(at.inboxDir, `${at.session}.jsonl`), "{not json\n");

  stopOn(at, NEW);

  const records = readRecords({ dir: join(at.home, ".pairingbuddy", "control", "records") });
  assert.notEqual(records.find((record) => record.session_id === at.session)?.state, "done", JSON.stringify(records));
});

for (const source of ["compact", "clear"]) {
  test(`matching build on SessionStart after ${source} delivers a routed task and takes it from the inbox`, () => {
    const at = sessionWithRun(`stop-drift-same-build-${source}`);
    startOn(at, OLD);
    deliver({ inboxDir: at.inboxDir, deliveries: [{ session_id: at.session, task: "Task 10: Totals" }] });

    const told = hook("session-start.mjs", at, OLD, { hook_event_name: "SessionStart", source });

    assert.match(JSON.stringify(told), /Task 10: Totals/);
    assert.deepEqual(readInbox({ inboxDir: at.inboxDir, session_id: at.session }), []);
  });
}

test("drifted build on the prompt hook leaves a routed task or answer in the inbox for the restarted session", () => {
  const at = sessionWithRun("stop-drift-prompt-hook");
  startOn(at, OLD);
  deliver({
    inboxDir: at.inboxDir,
    deliveries: [
      { session_id: at.session, task: "Task 10: Totals" },
      { session_id: at.session, text: "Use the second design" },
    ],
  });

  const told = hook("prompt-resume.mjs", at, NEW, { hook_event_name: "UserPromptSubmit", prompt: "what is left?" });

  assert.doesNotMatch(JSON.stringify(told), /Task 10: Totals|Use the second design/);
  assert.deepEqual(readInbox({ inboxDir: at.inboxDir, session_id: at.session }), [{ task: "Task 10: Totals" }, { text: "Use the second design" }]);
});

test("drifted build on SessionStart after compact or clear leaves routed entries in the inbox", () => {
  const at = sessionWithRun("stop-drift-compact-clear");
  startOn(at, OLD);
  deliver({
    inboxDir: at.inboxDir,
    deliveries: [
      { session_id: at.session, task: "Task 10: Totals" },
      { session_id: at.session, text: "Use the second design" },
    ],
  });
  const restartOn = (source) => hook("session-start.mjs", at, NEW, { hook_event_name: "SessionStart", source });

  const told = [restartOn("compact"), restartOn("clear")];

  assert.doesNotMatch(JSON.stringify(told), /Task 10: Totals|Use the second design/);
  assert.deepEqual(readInbox({ inboxDir: at.inboxDir, session_id: at.session }), [{ task: "Task 10: Totals" }, { text: "Use the second design" }]);
});
