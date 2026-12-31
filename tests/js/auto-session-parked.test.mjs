// In auto mode pb keeps going when every unit is parked too. With no run open there is no ledger to carry the gate hook's
// verdict, so the hooks that see the session's permission mode record it once more, at the session level, in the project's
// store (shared-node/session-mode.mjs), and one reader (autoNow) answers for an open run and for none. A record of another
// session, of a session whose process is gone, or older than its session's start does not count, and an env var set on a
// Bash call is never anyone's word. With no run open and an auto session, each kind of parked unit takes pb's route: a
// publish goes out as a draft, a gate question pb answers itself under auto is answered, a set-aside unit is settled. A
// hold the session set, a withdrawn approval and a [HUMAN] task still wait. Synthetic records, real temp repos.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { processStart } from "../../shared-node/owner-process.mjs";
import { autoGateCause, autoPublishCause, parkedRoute, parkedWait, settlesItself } from "../../shared-node/parked-view.mjs";
import { pbBuild } from "../../shared-node/pb-build.mjs";
import { SESSION_MODE_FILE, autoNow, readSessionMode, recordSessionMode, sessionAuto } from "../../shared-node/session-mode.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { builtOnce, env, ignorePlan, makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";

const SID = "session-auto-1";
const OTHER = "session-other-2";
const AUTO = { mode: "auto", source: "permission_mode" };
const DEFAULT = { mode: "default", source: "permission_mode" };

// This test's own process stands for the session's: it runs, so a record that names it is of a live session.
const LIVE = { v: 1, pid: process.pid, start: processStart(process.pid), host: hostname() };
const live = { host: hostname(), start: LIVE.start };
const GONE = { ...LIVE, start: "Mon Jan  1 00:00:00 2001" };

const payload = (mode, over = {}) => ({ session_id: SID, permission_mode: mode, ...over });
const record = (dir, mode, over = {}, opts = {}) => recordSessionMode(dir, payload(mode, over), { env: {}, process: LIVE, ...opts });

// ---------- the record ----------

test("a hook records the session's verdict in the main checkout's store: its mode, source, time, session and process", () => {
  const repo = makeRepo({ openTask: false });

  assert.equal(record(repo.dir, "auto"), true);

  const said = readSessionMode(repo.dir);
  assert.equal(said.mode, "auto");
  assert.equal(said.auto, true);
  assert.equal(said.source, "permission_mode");
  assert.equal(said.sessionId, SID);
  assert.deepEqual(said.process, LIVE);
  assert.ok(Number.isFinite(Date.parse(said.at)));
  assert.ok(existsSync(join(repo.dir, ".pairingbuddy", "run", SESSION_MODE_FILE)));
});

test("a newer verdict replaces the older one, and a session that leaves auto mode is recorded as not auto", () => {
  const repo = makeRepo({ openTask: false });
  record(repo.dir, "auto");

  assert.equal(record(repo.dir, "acceptEdits"), true);

  assert.equal(readSessionMode(repo.dir).auto, false);
  assert.equal(readSessionMode(repo.dir).mode, "acceptEdits");
  assert.equal(record(repo.dir, "auto", { session_id: OTHER }), true, "another session's verdict replaces it too");
  assert.equal(readSessionMode(repo.dir).sessionId, OTHER);
});

test("the same verdict is not written again while it is fresh, and a forced write (a session start) always is", () => {
  const repo = makeRepo({ openTask: false });
  record(repo.dir, "auto");

  assert.equal(record(repo.dir, "auto"), false);
  assert.equal(record(repo.dir, "auto", {}, { force: true }), true);
});

test("the gate policy set in the hook's own environment is recorded as auto, with that source", () => {
  const repo = makeRepo({ openTask: false });

  record(repo.dir, "default", {}, { env: { PAIRINGBUDDY_GATE_POLICY: "auto" } });

  assert.equal(readSessionMode(repo.dir).auto, true);
  assert.equal(readSessionMode(repo.dir).source, "PAIRINGBUDDY_GATE_POLICY");
});

test("nothing is recorded with no session id, for a subagent's call, with no mode, or where pb does not work", () => {
  const repo = makeRepo({ openTask: false });
  const bare = join(repo.dir, "not-pb");
  mkdirSync(bare);
  execFileSync("git", ["init", "-q"], { cwd: bare });

  assert.equal(record(repo.dir, "auto", { session_id: undefined }), false);
  assert.equal(record(repo.dir, "auto", { agent_id: "a1" }), false);
  assert.equal(record(repo.dir, undefined), false);
  assert.equal(record(bare, "auto"), false);
  assert.equal(readSessionMode(repo.dir), null);
});

// ---------- the hooks that see the permission mode ----------

const HOOKS = join(import.meta.dirname, "..", "..", "hooks");
const runHook = (name, body) => spawnSync(process.execPath, [join(HOOKS, name)], { input: JSON.stringify(body), encoding: "utf8", env: env({ PAIRINGBUDDY_GATE_POLICY: "" }), timeout: 30_000 });

for (const [hook, body] of [
  ["gate-boot.mjs", { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } }],
  ["prompt-resume.mjs", { hook_event_name: "UserPromptSubmit", prompt: "carry on" }],
  ["session-start.mjs", { hook_event_name: "SessionStart", source: "startup" }],
]) {
  test(`${hook} records the session's verdict with no run open, and a later one that left auto mode`, () => {
    const repo = makeRepo({ openTask: false });

    const ran = runHook(hook, { ...body, session_id: SID, cwd: repo.dir, permission_mode: "auto" });

    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(readSessionMode(repo.dir)?.auto, true, JSON.stringify(readSessionMode(repo.dir)));
    assert.equal(readSessionMode(repo.dir).sessionId, SID);
    runHook(hook, { ...body, session_id: SID, cwd: repo.dir, permission_mode: "default" });
    assert.equal(readSessionMode(repo.dir).auto, false);
  });
}

test("a subagent's call records nothing: its mode is not the session's", () => {
  const repo = makeRepo({ openTask: false });

  runHook("gate-boot.mjs", { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" }, session_id: SID, cwd: repo.dir, permission_mode: "auto", agent_id: "a1", agent_type: "general-purpose" });

  assert.equal(readSessionMode(repo.dir), null);
});

// ---------- the one reader ----------

test("the record counts for its own live session only", () => {
  const repo = makeRepo({ openTask: false });
  record(repo.dir, "auto");

  assert.equal(sessionAuto(repo.dir, { sessionId: SID, probe: live }), true);
  assert.equal(sessionAuto(repo.dir, { sessionId: OTHER, probe: live }), false, "another session's record");
  assert.equal(sessionAuto(repo.dir, { sessionId: undefined, probe: live }), false, "a caller that names no session");
  assert.equal(sessionAuto(repo.dir, { sessionId: SID, probe: { host: hostname(), start: null } }), false, "its process is gone");
});

test("a record older than its session's start does not count", () => {
  const repo = makeRepo({ openTask: false });
  record(repo.dir, "auto", {}, { process: { ...LIVE, start: "Fri Dec 31 23:59:59 2100" } });

  assert.equal(sessionAuto(repo.dir, { sessionId: SID, probe: { host: hostname(), start: "Fri Dec 31 23:59:59 2100" } }), false);
  record(repo.dir, "auto", {}, { process: GONE, force: true });
  assert.equal(sessionAuto(repo.dir, { sessionId: SID, probe: live }), false, "a process that is not the one recorded");
});

test("autoNow: an open run's ledger rules while it is open; with none open, the session's record does", () => {
  const repo = makeRepo({ ledger: { policy: DEFAULT } });
  record(repo.dir, "auto");
  const as = { sessionId: SID, probe: live };

  assert.equal(autoNow(repo.dir, null, as), false, "the open run's ledger says not auto");
  assert.equal(autoNow(repo.dir, { policy: AUTO }, as), true);

  const idle = makeRepo({ openTask: false });
  assert.equal(autoNow(idle.dir, null, as), false, "no record");
  record(idle.dir, "auto");
  assert.equal(autoNow(idle.dir, null, as), true);
  assert.equal(autoNow(idle.dir, null, { ...as, sessionId: OTHER }), false);
  record(idle.dir, "default");
  assert.equal(autoNow(idle.dir, null, as), false);
});

// ---------- the routes, pure ----------

const HEAD = "abc1234";
// A parked unit.json with a task whose full suite passed at its head: green work to publish.
const GREEN = { tasks: [{ title: "Task A", headSha: HEAD, fullSuite: { passed: true, head: HEAD } }] };
const publishEntry = (over = {}) => ({ id: "001-export", unit: "Export", kind: "publish", head: HEAD, ...over });
const publishLedger = (over = {}) => ({ policy: DEFAULT, gates: {}, stop: null, needsHuman: { gate: "G:publish", reason: "the pull request waits for the human's approval", seq: 4 }, ...over });

test("under an auto session a parked publish is pb's to send out as a draft, not the human's", () => {
  assert.equal(parkedRoute(publishEntry(), publishLedger(), { auto: true })?.route, "auto-publish");
  assert.equal(parkedWait(publishEntry(), publishLedger(), { auto: true }), null);
  assert.equal(parkedRoute(publishEntry(), publishLedger(), {}), null, "with no auto verdict it waits as before");
});

test("a parked publish whose human-ordered rework an older pb kept at the ceiling is work pb takes up", () => {
  const ambiguity = "Should a retried order cancel heal itself?";
  const unit = { ...GREEN, questions: [{ gate: "session", task: "Task A", ambiguity, answer: "Yes: make it resume where it stopped.", settled: "keep" }, { kind: "note", gate: "session", task: "Task A", note: `A rework was asked for, but the unit had reached the ceiling of 5 rework rounds, so it is a doubt for your review instead: ${ambiguity}` }] };
  assert.equal(parkedRoute(publishEntry(), publishLedger(), { unit })?.route, "work");
});

test("a held unit, a withdrawn approval, a voided one and a publish pb already took up at this head still wait", () => {
  assert.equal(parkedRoute(publishEntry({ hold: { reason: "the human wants to read it first" } }), publishLedger(), { auto: true }), null);
  const withdrawn = { voidedGates: [{ gate: "G:publish", record: { source: "auto" }, reason: "withdrawn by human: rework", withdrawn: { by: "human", at: "2026-12-24T10:00:00.000Z", headSha: HEAD } }] };
  assert.equal(parkedRoute(publishEntry(), publishLedger(withdrawn), { auto: true }), null);
  const voided = publishLedger({ needsHuman: { gate: "G:publish", reason: "the G:publish approval no longer holds: run/pr-body.md changed", seq: 5 } });
  assert.equal(parkedRoute(publishEntry(), voided, { auto: true }), null);
  assert.equal(parkedRoute(publishEntry({ offered: [autoPublishCause(publishEntry(), undefined)] }), publishLedger(), { auto: true }), null);
  assert.equal(parkedRoute(publishEntry({ head: "def5678" }), publishLedger(withdrawn), { auto: true })?.route, "auto-publish", "new work is judged afresh");
});

test("a unit parked under auto is not taken up on its own ledger's word once the session now is not auto", () => {
  assert.equal(parkedRoute(publishEntry(), publishLedger({ policy: AUTO }), { auto: false }), null);
  assert.equal(parkedRoute(typeEntry(), typeLedger({ policy: AUTO }), { auto: false }), null);
});

const typeEntry = (over = {}) => ({ id: "002-t8", unit: "T8", kind: "decision", head: HEAD, ...over });
const typeLedger = (over = {}) => ({ policy: DEFAULT, gates: {}, stop: null, needsHuman: { gate: "G:type", reason: "the classifier does not report certain", seq: 3 }, ...over });

test("under an auto session a gate question pb answers itself under auto is pb's, once per head", () => {
  assert.equal(parkedRoute(typeEntry(), typeLedger(), { auto: true })?.route, "auto-gate");
  assert.equal(parkedWait(typeEntry(), typeLedger(), { auto: true }), null);
  assert.equal(parkedRoute(typeEntry(), typeLedger(), {}), null);
  assert.equal(parkedRoute(typeEntry({ offered: [autoGateCause(typeEntry(), "G:type", undefined)] }), typeLedger(), { auto: true, unit: GREEN })?.route, "settle", "back the same, pb settles it and its draft carries the question (progress rule 4)");
});

test("a hold, the human's go-on wait and a withdrawn answer keep a gate question the human's; a stopped run is pb's to settle", () => {
  assert.equal(parkedRoute(typeEntry({ hold: { reason: "ask me" } }), typeLedger(), { auto: true }), null);
  assert.equal(parkedRoute(typeEntry(), typeLedger({ needsHuman: { gate: "G:type", wait: "go-on", reason: "the human said stop", seq: 3 } }), { auto: true }), null);
  const withdrawn = { voidedGates: [{ gate: "G:type", record: { source: "human" }, reason: "withdrawn by human: wrong type", withdrawn: { by: "human", at: "2026-12-24T10:00:00.000Z", headSha: HEAD } }] };
  assert.equal(parkedRoute(typeEntry(), typeLedger(withdrawn), { auto: true }), null);
  assert.equal(parkedRoute(typeEntry(), typeLedger({ stop: { code: "tests-red", reason: "red", seq: 1 } }), { auto: true, unit: GREEN })?.route, "settle");
});

test("a unit set aside on pb's own refusal is settled under an auto session, though its own ledger was not auto", () => {
  const refused = { id: "003-x", unit: "X", kind: "decision", held: true, selfFault: true, failure: "pb task end refused", failureKey: "refused", offered: ["failure:refused"], head: HEAD };
  const ledger = { policy: DEFAULT, stop: null, needsHuman: null };

  assert.equal(settlesItself(refused, ledger, { auto: true, unit: GREEN }), true);
  assert.equal(settlesItself(refused, ledger, { unit: GREEN }), false);
});

test("a [HUMAN] task still waits on the human under an auto session", () => {
  const plan = "# Plan\n\n## Tasks\n\n### Tracer 1\n\n#### PR: Sign\n\n- [ ] **Task 1: [HUMAN] Sign the form**\n";
  const entry = { id: "004-sign", unit: "Sign", kind: "human-task", branch: null, why: "its first task is a human task" };

  assert.equal(parkedRoute(entry, null, { auto: true, planText: plan, parked: ["Sign"] }), null);
});

// ---------- the CLI, with no run open ----------

const parkedDir = (dir, id) => join(dir, ".pairingbuddy", "parked", id);
const parkedRun = (dir, id) => join(parkedDir(dir, id), ".pairingbuddy", "run");
const openLedger = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");

// No unit open; one parked unit, as pb unit park leaves it.
const fixture = builtOnce(({ entry, ledger }) => {
  const repo = makeRepo({ openTask: false });
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: repo.dir, encoding: "utf8" }).trim();
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, encoding: "utf8" }).trim();
  const { id } = entry;
  mkdirSync(join(parkedRun(repo.dir, id), "task"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", ".gitignore"), "*\n");
  ignorePlan(repo.dir, ".pairingbuddy/test-config.json");
  writeLedger(join(parkedRun(repo.dir, id), "task", "ledger.json"), { ...baseLedger({ task: entry.unit }), stage: { name: "intake", status: "done", runId: "r1", attempt: 1 }, ...ledger });
  writeFileSync(join(parkedRun(repo.dir, id), "unit.json"), JSON.stringify({ unit: entry.unit, branch, base: "main", tasks: [] }));
  writeFileSync(join(parkedDir(repo.dir, id), "parked.json"), JSON.stringify({ plan: null, branch, head, why: null, place: 1, ...entry }));
  return { repo, head };
});

const AT_TYPE = { entry: { id: "001-t8", unit: "T8", kind: "decision", why: "it waits for the human at G:type" }, ledger: { kind: "code", taskType: "config_change", policy: DEFAULT, needsHuman: { gate: "G:type", reason: "the classifier does not report certain", seq: 3 } } };
const AT_PUBLISH = { entry: { id: "002-export", unit: "Export", kind: "publish", why: "its pull request waits for the human's approval" }, ledger: { kind: "publish", taskType: "publish", stage: { name: "pr-draft", status: "done", runId: "r1", attempt: 1 }, stages: [{ name: "pr-draft", status: "done" }], policy: DEFAULT, needsHuman: { gate: "G:publish", reason: "the pull request waits for the human's approval", seq: 4 } } };

const asSession = (sessionId = SID) => ({ CLAUDE_CODE_SESSION_ID: sessionId, PAIRINGBUDDY_GATE_POLICY: "" });
const status = (repo, env = asSession()) => {
  const said = pbWithEnv(repo, env, "status", "--action", "--json");
  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  return JSON.parse(said.stdout);
};

for (const [name, kind] of [["a gate question", AT_TYPE], ["a publish", AT_PUBLISH]]) {
  test(`no run open, an auto session: ${name} parked is taken up by pb, not left to /pb-questions`, () => {
    const { repo } = fixture(kind);
    record(repo.dir, "auto");

    const said = status(repo);

    assert.equal(said.run, null);
    assert.match(said.action, new RegExp(`unit switch ${kind.entry.id}\\b`), said.action);
    assert.notEqual(said.humanHolds, true);
  });

  test(`no run open, no record or a stale one: ${name} parked waits for the human as before`, () => {
    const { repo } = fixture(kind);
    assert.match(status(repo).action, /pb-questions/, "no record");
    record(repo.dir, "auto", { session_id: OTHER });
    assert.match(status(repo).action, /pb-questions/, "another session's record");
    record(repo.dir, "auto", {}, { process: GONE, force: true });
    assert.match(status(repo).action, /pb-questions/, "a session whose process is gone");
    record(repo.dir, "default");
    assert.match(status(repo).action, /pb-questions/, "a session that left auto mode");
  });

  test(`an env var set on the call is no one's word: ${name} parked still waits`, () => {
    const { repo } = fixture(kind);

    assert.match(status(repo, { ...asSession(), PAIRINGBUDDY_GATE_POLICY: "auto" }).action, /pb-questions/);
  });

  test(`a hold set with pb unit park --hold still holds ${name} under an auto session`, () => {
    const { repo } = fixture({ ...kind, entry: { ...kind.entry, hold: { reason: "the human reads it first", at: "2026-12-24T10:00:00.000Z", why: null } } });
    record(repo.dir, "auto");

    assert.match(status(repo).action, /pb-questions/);
  });
}

test("the Stop hook of an auto session with no run open sends the session to take a parked gate question up, not to end", () => {
  const { repo } = fixture(AT_TYPE);

  const ran = runHook("stop.mjs", { hook_event_name: "Stop", session_id: SID, cwd: repo.dir, permission_mode: "auto", stop_hook_active: false });

  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, new RegExp(`unit switch ${AT_TYPE.entry.id}\\b`), ran.stdout);
});

test("taking a parked gate question up under an auto session hands it to the auto policy: the question goes, the run says auto", () => {
  const { repo } = fixture(AT_TYPE);
  record(repo.dir, "auto");

  const switched = pbWithEnv(repo, asSession(), "unit", "switch", AT_TYPE.entry.id);

  assert.equal(switched.code, 0, `${switched.stderr}${switched.stdout}`);
  const ledger = readLedger(openLedger(repo));
  assert.equal(ledger.needsHuman, null);
  assert.equal(ledger.policy.mode, "auto");
  const evaluated = pbWithEnv(repo, asSession(), "gate", "eval");
  assert.equal(evaluated.code, 0, `${evaluated.stderr}${evaluated.stdout}`);
  assert.notEqual(JSON.parse(evaluated.stdout).result, "needs-human", evaluated.stdout);
  assert.equal(readLedger(openLedger(repo)).gates["G:type"]?.source, "auto", "pb answered it and recorded its answer");
});

test("taking a parked publish up under an auto session hands G:publish to the auto policy, which sends drafts", () => {
  const { repo } = fixture(AT_PUBLISH);
  record(repo.dir, "auto");

  const switched = pbWithEnv(repo, asSession(), "unit", "switch", AT_PUBLISH.entry.id);

  assert.equal(switched.code, 0, `${switched.stderr}${switched.stdout}`);
  const ledger = readLedger(openLedger(repo));
  assert.equal(ledger.needsHuman, null, "gate eval judges G:publish again, under auto");
  assert.equal(ledger.policy.mode, "auto", "so pb publish opens it as a draft (shared-node/drafts.mjs)");
});

test("a parked publish pb took up once at this head and that came back waits for the human: no loop", () => {
  const { repo } = fixture(AT_PUBLISH);
  record(repo.dir, "auto");
  const entryPath = join(parkedDir(repo.dir, AT_PUBLISH.entry.id), "parked.json");
  const entry = JSON.parse(readFileSync(entryPath, "utf8"));
  writeFileSync(entryPath, JSON.stringify({ ...entry, offered: [autoPublishCause(entry, pbBuild())] }));

  assert.match(status(repo).action, /pb-questions/);
});
