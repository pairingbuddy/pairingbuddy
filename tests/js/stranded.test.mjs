// Scenario stranded: a stage whose session is gone reads as the human's to take over (shared-node/stranded.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";

import { STRANDED_GATE, STRANDED_MS, TAKE_OVER_LINE, adoptNeedsForce, isStranded, ownerProbePid, ownerProcessAlive, sessionProcessOf, withStranded } from "../../shared-node/stranded.mjs";

const STARTED = Date.parse("2026-11-22T10:00:00.000Z");
const LEDGER = { v: 1, seq: 4, owner: { sessionId: "s1", lastSeen: "2026-11-22T10:00:00.000Z" }, stage: { name: "code-tdd", status: "active", startedAt: "2026-11-22T10:00:00.000Z" }, stop: null, needsHuman: null };
const LATER = STARTED + STRANDED_MS + 1;

test("stranded: nothing moved for longer than the span", () => {
  assert.equal(isStranded(LEDGER, { self: "s-self", now: LATER }), true);
});

test("stranded: a ledger write within the span is the stage moving, though its owner is silent in a long Workflow call", () => {
  assert.equal(isStranded(LEDGER, { self: "s-self", now: LATER, ledgerWrittenMs: LATER - 60_000 }), false);
});

test("stranded: an agent this session spawned still running keeps it working", () => {
  assert.equal(isStranded(LEDGER, { self: "s-self", now: LATER, spawnRunning: true }), false);
});

test("stranded: a stop, a question or no active stage is not stranded", () => {
  for (const ledger of [{ ...LEDGER, stop: { code: "step-failed", seq: 3 } }, { ...LEDGER, needsHuman: { gate: "G:task-end", seq: 3 } }, { ...LEDGER, stage: { ...LEDGER.stage, status: "done" } }]) {
    assert.equal(isStranded(ledger, { self: "s-self", now: LATER }), false);
  }
});

test("stranded: with no clock nothing is stranded", () => {
  assert.equal(isStranded(LEDGER, { self: "s-self", now: undefined }), false);
});

test("stranded: the views read it as the question waiting on the human, once per ledger seq", () => {
  assert.deepEqual(withStranded(LEDGER, { self: "s-self", now: LATER }).needsHuman, { gate: STRANDED_GATE, reason: "take over the run: its session is gone", seq: 4 });
  assert.equal(withStranded(LEDGER, { self: "s-self", now: STARTED }), LEDGER);
});

test("stranded: the span is pb human adopt's own, so a plain adopt takes a stranded run", async () => {
  const { ADOPT_RECENT_MS } = await import("../../shared-node/ledger.mjs");

  assert.equal(STRANDED_MS, ADOPT_RECENT_MS);
});

test("stranded: the take-over line names the shim pb writes, and only when it is there", async () => {
  const { SHIM } = await import("../../shared-node/verbs.mjs");

  assert.equal(TAKE_OVER_LINE, `type: !${SHIM} human adopt`);
  assert.equal(withStranded(LEDGER, { self: "s-self", now: LATER, shim: true }).needsHuman.fix, TAKE_OVER_LINE);
  assert.equal(withStranded(LEDGER, { self: "s-self", now: LATER, shim: false }).needsHuman.fix, undefined);
});

// The gone rule claims a gone session only on positive evidence: the owner is another session, known by name, last seen
// longer ago than the span, and the ledger is one this code reads. Live: the mod reloaded under a pb bump with no restart,
// its memory of agents emptied, and the pane said the session that showed it was gone.
const SELF = "s-self";
const OTHER_OWNED = { ...LEDGER, v: 1, owner: { sessionId: "s-other", lastSeen: LEDGER.owner.lastSeen } };

test("gone rule: a session gone on positive evidence still reads as stranded", () => {
  assert.equal(isStranded(OTHER_OWNED, { now: LATER, self: SELF }), true);
});

test("gone rule: the session showing the pane owns the run, so it is not gone, though it saw none of the stage's agents (a reload)", () => {
  const owned = { ...OTHER_OWNED, owner: { ...OTHER_OWNED.owner, sessionId: SELF } };

  assert.equal(isStranded(owned, { now: LATER, self: SELF }), false);
  assert.equal(withStranded(owned, { now: LATER, self: SELF, shim: true }), owned);
});

test("gone rule: with this session's own id unknown, nothing is claimed gone", () => {
  for (const self of [undefined, null, ""]) assert.equal(isStranded(OTHER_OWNED, { now: LATER, self }), false, String(self));
});

test("gone rule: a missing, unowned or unreadable owner record is no evidence (an old record, a run just opened or switched)", () => {
  const records = [undefined, null, "s-other", { sessionId: null, lastSeen: null }, { sessionId: "s-other" }, { sessionId: "s-other", lastSeen: "not a time" }, { lastSeen: LEDGER.owner.lastSeen }];
  for (const owner of records) assert.equal(isStranded({ ...OTHER_OWNED, owner }, { now: LATER, self: SELF }), false, JSON.stringify(owner));
});

test("gone rule: an owner seen within the span is not gone, though the ledger and the spawns are quiet", () => {
  const seen = { ...OTHER_OWNED, owner: { sessionId: "s-other", lastSeen: new Date(LATER - 60_000).toISOString() } };

  assert.equal(isStranded(seen, { now: LATER, self: SELF }), false);
});

test("gone rule: a ledger of a version this code does not know is no evidence (pb bumped without a restart)", () => {
  for (const v of [2, undefined, "1"]) assert.equal(isStranded({ ...OTHER_OWNED, v }, { now: LATER, self: SELF }), false, String(v));
});

test("gone rule: the version it reads is the ledger's own", async () => {
  const { LEDGER_VERSION } = await import("../../shared-node/ledger.mjs");
  const { KNOWN_LEDGER_VERSION } = await import("../../shared-node/stranded.mjs");

  assert.equal(KNOWN_LEDGER_VERSION, LEDGER_VERSION);
});

test("gone rule: a workflow this session saw start and end still reads as ended, whoever owns the run", () => {
  const owned = { ...OTHER_OWNED, owner: { ...OTHER_OWNED.owner, sessionId: SELF } };

  assert.equal(withStranded(owned, { now: LATER, self: SELF, stageRanHere: true }).needsHuman.gate, "workflow-ended");
});

test("gone rule: a unit taken up again counts as the ledger moving now, so a run switch never reads as quiet", async () => {
  const { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { parkedLedgerPath, parkedRootOf, unparkRun } = await import("../../shared-node/parked.mjs");
  const root = mkdtempSync(join(tmpdir(), "pb-unpark-"));
  const id = "001-unit";
  const parked = parkedLedgerPath(root, id);
  mkdirSync(join(parked, ".."), { recursive: true });
  writeFileSync(join(parkedRootOf(root, id), "parked.json"), JSON.stringify({ unit: "unit", branch: "b", place: 1 }));
  writeFileSync(parked, JSON.stringify(OTHER_OWNED));
  utimesSync(parked, new Date(STARTED), new Date(STARTED));
  const before = Date.now();

  unparkRun(root, id);

  const movedAt = statSync(join(root, ".pairingbuddy", "run", "task", "ledger.json")).mtimeMs;
  rmSync(root, { recursive: true, force: true });

  assert.ok(movedAt >= before - 1_000, `the ledger reads as written at ${movedAt}, before the switch at ${before}`);
});

// Two live sessions on one repo (left over from the gone rule): the owner blocked in a long Workflow call writes no ledger
// for the span, so its lastSeen alone reads as gone. The owner record carries the owner's process (pid, its start time and
// the host), and on this host a live process with that start time is the owner still there.
const START = "Wed Dec 16 22:18:33 2026";
const PROCESS = { v: 1, pid: 4242, start: START, host: "this-host" };
const WITH_PROCESS = { ...OTHER_OWNED, owner: { ...OTHER_OWNED.owner, process: PROCESS } };

test("owner process: alive on this host with the recorded start time, stale heartbeat: not gone", () => {
  assert.equal(isStranded(WITH_PROCESS, { now: LATER, self: SELF, ownerProbe: { host: "this-host", start: START } }), false);
});

test("owner process: dead on this host, stale heartbeat: gone", () => {
  assert.equal(isStranded(WITH_PROCESS, { now: LATER, self: SELF, ownerProbe: { host: "this-host", start: null } }), true);
});

test("owner process: the pid reused by another process (a different start time) counts as dead", () => {
  assert.equal(isStranded(WITH_PROCESS, { now: LATER, self: SELF, ownerProbe: { host: "this-host", start: "Thu Dec 17 09:00:00 2026" } }), true);
});

test("owner process: an old record with no process keeps the previous rule", () => {
  assert.equal(isStranded(OTHER_OWNED, { now: LATER, self: SELF, ownerProbe: { host: "this-host", start: START } }), true);
});

test("owner process: recorded on another host, or not probed, keeps the previous rule", () => {
  assert.equal(isStranded(WITH_PROCESS, { now: LATER, self: SELF, ownerProbe: { host: "other-host", start: START } }), true);
  assert.equal(isStranded(WITH_PROCESS, { now: LATER, self: SELF }), true);
});

test("owner process: the pure judgment (true alive, false dead, null cannot tell)", () => {
  const probe = { host: "this-host", start: START };
  assert.equal(ownerProcessAlive(WITH_PROCESS.owner, probe), true);
  assert.equal(ownerProcessAlive(WITH_PROCESS.owner, { ...probe, start: null }), false);
  assert.equal(ownerProcessAlive(WITH_PROCESS.owner, { ...probe, start: "other" }), false);
  assert.equal(ownerProcessAlive(OTHER_OWNED.owner, probe), null, "an old record");
  assert.equal(ownerProcessAlive(WITH_PROCESS.owner, { ...probe, host: "other-host" }), null, "another host");
  assert.equal(ownerProcessAlive(WITH_PROCESS.owner, undefined), null, "not probed");
  for (const process of [{ ...PROCESS, v: 2 }, { ...PROCESS, pid: "4242" }, { ...PROCESS, pid: 0 }, { ...PROCESS, start: "" }, { ...PROCESS, host: "" }, null, "4242"]) {
    assert.equal(ownerProcessAlive({ ...WITH_PROCESS.owner, process }, probe), null, JSON.stringify(process));
  }
});

test("owner process: the pane probes only a quiet stage another session owns with a process recorded", () => {
  assert.equal(ownerProbePid(WITH_PROCESS, { now: LATER, self: SELF }), 4242);
  assert.equal(ownerProbePid(WITH_PROCESS, { now: STARTED, self: SELF }), null, "not quiet yet");
  assert.equal(ownerProbePid(OTHER_OWNED, { now: LATER, self: SELF }), null, "no process recorded");
  assert.equal(ownerProbePid({ ...WITH_PROCESS, owner: { ...WITH_PROCESS.owner, sessionId: SELF } }, { now: LATER, self: SELF }), null, "its own run");
});

test("owner process: pb human adopt needs --force while the owner's process runs here, whatever its lastSeen", () => {
  assert.equal(adoptNeedsForce({ alive: true, seenRecently: false }), "alive");
  assert.equal(adoptNeedsForce({ alive: false, seenRecently: false }), null, "dead and stale");
  assert.equal(adoptNeedsForce({ alive: false, seenRecently: true }), "recent", "the pid is required dead, not a way past the recent rule");
  assert.equal(adoptNeedsForce({ alive: null, seenRecently: true }), "recent", "an old record: the previous rule");
  assert.equal(adoptNeedsForce({ alive: null, seenRecently: false }), null);
});

test("owner process: the session's process is the nearest ancestor of the hook that is not a shell", () => {
  const claude = { pid: 10, start: START, comm: "claude" };
  assert.deepEqual(sessionProcessOf([{ pid: 12, start: "x", comm: "/bin/sh" }, { pid: 11, start: "y", comm: "-zsh" }, claude], "h"), { v: 1, pid: 10, start: START, host: "h" });
  assert.deepEqual(sessionProcessOf([{ pid: 20, start: START, comm: "node" }], "h"), { v: 1, pid: 20, start: START, host: "h" }, "claude run by node");
  assert.equal(sessionProcessOf([{ pid: 12, start: "x", comm: "bash" }], "h"), null, "only shells: nothing to record");
  assert.equal(sessionProcessOf([], "h"), null);
  assert.equal(sessionProcessOf([claude], ""), null, "no host");
});
