// Scenario: the one failure pattern (shared-node/auto-route.mjs). Every way a run can fail goes through the same steps:
// classify what holds the run (holdFrom), route it (autoDecide over the table), and say what the session does next (retry,
// set the unit aside, or wait on the human). The Stop hook and the PreToolUse gate read the same rule for "work can move".
// Everything here is pure: no git, no files, no CLI, so each failure scenario is a unit test of the pattern.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  STAGE_TRIES, AUTO_RETRIES, CHAIN_CAP, CYCLE_LIMIT, LOOP_LIMIT, STAGE_SILENT_MS, STATUS_LOOP_LIMIT,
  afterLoop, autoDecide, autoTurnEnd, forcedPark, forSession, holdFrom, isSelfFault, isWeighed, loopWhy, retryLater, stageSilentAt, workCanMove,
} from "../../shared-node/auto-route.mjs";

const none = { crashed: undefined, crashDetail: null, silentStage: null, goOnGate: null, answered: undefined, held: null, needsHuman: null, humanLine: false, refusal: () => undefined };

test("holdFrom: no fact holds the run, so the normal next action stands", () => {
  assert.equal(holdFrom(none), null);
});

test("holdFrom: a crash comes first, with pb's own words", () => {
  assert.deepEqual(holdFrom({ ...none, crashed: "stage finish", crashDetail: "boom", held: { code: "pb-crash", text: "x" } }), { kind: "crash", why: "boom" });
});

test("holdFrom: a silent stage is a dead stage", () => {
  assert.equal(holdFrom({ ...none, silentStage: "the build" }).kind, "dead-stage");
  assert.match(holdFrom({ ...none, silentStage: "the build" }).why, /the build ended without finishing or stopping/);
});

test("holdFrom: the human's own stop, as a question or as an answer, is theirs", () => {
  assert.equal(holdFrom({ ...none, goOnGate: "the publish gate" }).kind, "human-stopped-question");
  assert.equal(holdFrom({ ...none, answered: { answer: "stop", gate: "G" } }).kind, "answered-stop");
  assert.equal(holdFrom({ ...none, answered: { answer: "redo", gate: "G" } }).kind, "answered-gate");
});

test("holdFrom: a stop keeps its code, then a gate, then a line only the human types, then a refusal", () => {
  assert.deepEqual(holdFrom({ ...none, held: { code: "step-failed", text: "a step failed" } }), { kind: "stop", code: "step-failed", why: "its run stopped: a step failed" });
  assert.equal(holdFrom({ ...none, needsHuman: { gate: "G:publish", reason: "approve" } }).why, "it waits for the human at G:publish: approve");
  assert.equal(holdFrom({ ...none, needsHuman: { gate: "G:publish", reason: "" } }).why, "it waits for the human at G:publish");
  assert.equal(holdFrom({ ...none, humanLine: true }).kind, "human-line");
  assert.deepEqual(holdFrom({ ...none, refusal: () => ({ verb: "publish", message: "dirty" }) }), { kind: "refused", why: "pb publish refused: dirty" });
});

test("holdFrom: the refusal is only worked out when nothing before it holds", () => {
  let asked = 0;
  holdFrom({ ...none, held: { code: "blocked", text: "b" }, refusal: () => { asked += 1; return undefined; } });
  assert.equal(asked, 0);
});

test("isWeighed: only a run with a ledger and something holding it is weighed", () => {
  assert.equal(isWeighed({ hasLedger: false, humanHeld: true }), false);
  assert.equal(isWeighed({ hasLedger: true }), false);
  for (const key of ["humanHeld", "stopped", "crashed", "silent"]) assert.equal(isWeighed({ hasLedger: true, [key]: true }), true, key);
});

test("forcedPark: a hold the parking rule sees on its own is parked as it is; any other is parked as a decision", () => {
  assert.equal(forcedPark({ kind: "stop", code: "blocked" }), null);
  assert.equal(forcedPark({ kind: "gate" }), null);
  assert.deepEqual(forcedPark({ kind: "crash", why: "boom" }), { kind: "decision", why: "boom" });
});

test("isSelfFault: pb's own failures are tried again later; the human's decisions are not", () => {
  for (const hold of [{ kind: "crash" }, { kind: "dead-stage" }, { kind: "loop" }, { kind: "refused" }, { kind: "stop", code: "step-failed" }]) assert.equal(isSelfFault(hold), true, JSON.stringify(hold));
  for (const hold of [{ kind: "gate" }, { kind: "stop", code: "blocked" }, { kind: "answered-stop" }]) assert.equal(isSelfFault(hold), false, JSON.stringify(hold));
});

test("retryLater: pb's own failure is taken up again AUTO_RETRIES times, then it is the human's", () => {
  assert.equal(retryLater({ selfFault: true }), true);
  assert.equal(retryLater({ selfFault: true, autoRetries: AUTO_RETRIES - 1 }), true);
  assert.equal(retryLater({ selfFault: true, autoRetries: AUTO_RETRIES }), false);
  assert.equal(retryLater({ selfFault: true, goOn: true }), false);
  assert.equal(retryLater({ selfFault: false }), false);
});

test("loopWhy: the same state told LOOP_LIMIT times by the Stop hook is a loop", () => {
  assert.equal(loopWhy({ fingerprint: "a", count: LOOP_LIMIT - 1 }, "a"), null);
  assert.match(loopWhy({ fingerprint: "a", count: LOOP_LIMIT }, "a"), /named the same step/);
  assert.equal(loopWhy({ fingerprint: "a", count: LOOP_LIMIT }, "b"), null, "a moved state is no loop");
  assert.equal(loopWhy(null, "a"), null);
});

test("loopWhy: status readings, cycles and a long chain with no commit are loops too", () => {
  assert.match(loopWhy({ fingerprint: "a", statusCount: STATUS_LOOP_LIMIT }, "a"), /pb status named/);
  assert.match(loopWhy({ fingerprint: "a", history: Array(CYCLE_LIMIT).fill("a") }, "a"), /cycle/);
  assert.match(loopWhy({ fingerprint: "a", sinceHead: CHAIN_CAP }, "a"), /none of them made a commit/);
});

test("stageSilentAt: an active stage whose transcript is silent past the limit is dead; anything else is alive", () => {
  const ledger = { stop: null, stage: { status: "active", runId: "wf_1", transcriptDir: "/t" } };
  assert.equal(stageSilentAt(ledger, 0, STAGE_SILENT_MS + 1), true);
  assert.equal(stageSilentAt(ledger, 0, STAGE_SILENT_MS), false);
  assert.equal(stageSilentAt(ledger, null, STAGE_SILENT_MS * 2), false, "a folder that does not read is alive");
  assert.equal(stageSilentAt({ ...ledger, stop: { code: "x" } }, 0, STAGE_SILENT_MS * 2), false);
  assert.equal(stageSilentAt({ ...ledger, stage: { ...ledger.stage, runId: "" } }, 0, STAGE_SILENT_MS * 2), false);
  assert.equal(stageSilentAt({ ...ledger, stage: { ...ledger.stage, status: "done" } }, 0, STAGE_SILENT_MS * 2), false);
});

test("forSession and workCanMove: the step is this session's when nothing runs, an action stands and no other session owns the run", () => {
  const run = { running: false, action: "do it", owner: null, humanHolds: false };
  assert.equal(forSession(run, "s"), true);
  assert.equal(forSession({ ...run, owner: "s" }, "s"), true);
  assert.equal(forSession({ ...run, owner: "other" }, "s"), false);
  assert.equal(forSession({ ...run, running: true }, "s"), false);
  assert.equal(forSession({ ...run, action: null }, "s"), false);
  assert.equal(forSession({ ...run, action: undefined, owner: undefined }, "s"), false);
  assert.equal(workCanMove(run, "s"), true);
  assert.equal(workCanMove({ ...run, humanHolds: true }, "s"), false);
});

test("autoTurnEnd: under auto the turn end is blocked while work can move, read again at the loop limit, and kept as a stall past twice it", () => {
  const run = { running: false, action: "do it", owner: null, humanHolds: false };
  assert.equal(autoTurnEnd({ run, sessionId: "s", count: 1 }), "block");
  assert.equal(autoTurnEnd({ run: { ...run, humanHolds: true }, sessionId: "s", count: 1 }), "end");
  assert.equal(autoTurnEnd({ run: { ...run, owner: "other" }, sessionId: "s", count: 1 }), "end");
  assert.equal(autoTurnEnd({ run, sessionId: "s", count: LOOP_LIMIT }), "reread");
  assert.equal(autoTurnEnd({ run, sessionId: "s", count: 2 * LOOP_LIMIT + 1 }), "stall");
});

test("afterLoop: read again at the loop limit, a run that now waits on the human keeps the stall; one that moves on is told", () => {
  const run = { running: false, action: "do it", owner: null, humanHolds: false };
  assert.equal(afterLoop(run, "s"), "block");
  assert.equal(afterLoop({ ...run, humanHolds: true }, "s"), "stall");
  assert.equal(afterLoop({ ...run, running: true }, "s"), "end");
});

test("the pattern's caps are the table's: a stage runs STAGE_TRIES times, then the unit is set aside", () => {
  const hold = { kind: "stop", code: "check-failed" };
  assert.equal(autoDecide({ hold, clears: STAGE_TRIES - 2, park: "park" }).do, "retry");
  assert.equal(autoDecide({ hold, clears: STAGE_TRIES - 1, park: "park" }).do, "park");
});

test("loopWhy: a cycle is judged on the history whatever state was noted last, and a chain on the HEAD", () => {
  assert.match(loopWhy({ fingerprint: "b", history: Array(CYCLE_LIMIT).fill("a") }, "a"), /cycle/, "a cycle never repeats one state in a row");
  assert.match(loopWhy({ fingerprint: "b", head: "h", sinceHead: CHAIN_CAP }, "a", "h"), /none of them made a commit/);
  assert.equal(loopWhy({ fingerprint: "b", head: "h", sinceHead: CHAIN_CAP }, "a", "other"), null, "a commit since starts the chain again");
  assert.equal(loopWhy({ fingerprint: "b", count: LOOP_LIMIT, statusCount: STATUS_LOOP_LIMIT }, "a"), null, "the same state in a row is judged on the noted state only");
});

test("loopHoldFrom: a loop is a hold that names the step told", async () => {
  const { loopHoldFrom } = await import("../../shared-node/auto-route.mjs");
  assert.deepEqual(loopHoldFrom({ fingerprint: "a", count: LOOP_LIMIT, action: "run  pb\nstage" }, "a"), { kind: "loop", why: `pb named the same step ${LOOP_LIMIT} times and the run did not move (run pb stage)` });
  assert.equal(loopHoldFrom({ fingerprint: "a", count: 1 }, "a"), null);
});
