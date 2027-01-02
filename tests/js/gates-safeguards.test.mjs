// Safeguards for shared-node/gates.mjs: reopenedGate, an unreadable report stopping the gate when no artifacts are on file,
// the refusal when git has no HEAD, recordApproval restoring a redo and clearing only the stop its own gate set, and the
// redo's note taken back with it.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { baseLedger } from "./ledger-fixture.mjs";
import { PublishRefused, askReason, fileHash, gatesFor, handDoneTasks, publishFacts, recordAnswer, recordApproval, redoNote, reopenedGate, withoutRedoNote } from "../../shared-node/gates.mjs";
import { loadStages } from "../../shared-node/stages.mjs";
import { waitedSeconds } from "../../shared-node/glance.mjs";

const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));
const GATES = gatesFor(contract, "bug_fix");
const SCENARIOS_GATE = GATES.find(({ name }) => name === "G:scenarios");
const STOP = { code: "human-stopped", reason: "the human answered stop at G:scenarios", seq: 4 };

const ledgerWith = (fields) => ({ ...baseLedger(), taskType: "bug_fix", ...fields });
const redoLedger = (fields = {}) => ledgerWith({ stage: { name: "code-scenarios", status: "redo", runId: "r1", attempt: 1 }, stages: [{ name: "code-scenarios", status: "redo" }], ...fields });

test("reopened-gate-is-the-gate-of-a-stage-sent-back", () => {
  assert.deepEqual(reopenedGate(GATES, redoLedger()), SCENARIOS_GATE);
});

test("no-gate-is-reopened-while-the-stage-is-done", () => {
  assert.equal(reopenedGate(GATES, ledgerWith({ stage: { name: "code-scenarios", status: "done", runId: "r1", attempt: 1 } })), undefined);
});

test("approval-of-the-reopened-gate-restores-its-stage-to-done", () => {
  const approved = recordApproval(redoLedger(), "G:scenarios", GATES);

  assert.equal(approved.stage.status, "done");
  assert.deepEqual(approved.stages, [{ name: "code-scenarios", status: "done" }]);
  assert.deepEqual(approved.gates["G:scenarios"], { source: "human-cli", answer: "approve" });
});

test("approval-of-another-gate-leaves-the-redo-standing", () => {
  const approved = recordApproval(redoLedger(), "G:task-end", GATES);

  assert.equal(approved.stage.status, "redo");
  assert.deepEqual(approved.stages, [{ name: "code-scenarios", status: "redo" }]);
});

test("approval-clears-the-stop-its-own-gate-set", () => {
  const stopped = ledgerWith({ gates: { "G:scenarios": { source: "human", answer: "stop" } }, stop: STOP });

  assert.equal(recordApproval(stopped, "G:scenarios", GATES).stop, null);
});

test("approval-of-another-gate-keeps-the-stop", () => {
  const stopped = ledgerWith({ gates: { "G:scenarios": { source: "human", answer: "stop" } }, stop: STOP });

  assert.deepEqual(recordApproval(stopped, "G:task-end", GATES).stop, STOP);
});

const DOUBTS = [{ step: "listing scenarios", ambiguity: "An empty order returns int 0, not 0.0." }];

test("approval-keeps-the-doubts-it-was-given-past", () => {
  const asked = ledgerWith({ needsHuman: { gate: "G:task-end", reason: "open doubts", seq: 3, doubts: DOUBTS } });

  const approved = recordApproval(asked, "G:task-end", GATES);

  assert.equal(approved.needsHuman, null, "the question is answered");
  assert.deepEqual(approved.gates["G:task-end"].doubts, DOUBTS, "the gate record keeps the doubts the human approved past, for the report");
});

test("an approve answered in the question keeps its doubts too", () => {
  const asked = ledgerWith({ needsHuman: { gate: "G:task-end", reason: "open doubts", seq: 3, doubts: DOUBTS } });

  const answered = recordAnswer(asked, "G:task-end", "approve", GATES);

  assert.deepEqual(answered.gates["G:task-end"], { source: "human", answer: "approve", doubts: DOUBTS });
});

function runRoot(report) {
  const root = mkdtempSync(join(tmpdir(), "gates-safeguards-"));
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
  if (report !== undefined) writeFileSync(join(root, ".pairingbuddy", "run", "task", "report.json"), report);
  return root;
}

const askingLedger = (root) => ledgerWith({ configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")), policy: { mode: "auto", source: "constant" } });

for (const [label, report] of [["not JSON", "{ not json"], ["a list that is no array", JSON.stringify({ gaps: "none" })]]) {
  test(`report-that-is-${label.replace(/ /g, "-")}-stops-the-gate-with-no-artifacts-on-file`, () => {
    const root = runRoot(report);

    assert.equal(askReason(contract, askingLedger(root), SCENARIOS_GATE, root), `${join(root, ".pairingbuddy", "run", "task", "report.json")} cannot be read`);
  });
}

test("no-report-and-no-artifacts-pass-under-auto", () => {
  const root = runRoot();

  assert.equal(askReason(contract, askingLedger(root), SCENARIOS_GATE, root), null);
});

test("publish-facts-refuse-when-git-has-no-head", () => {
  const root = runRoot();
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ base: "main", baseSha: "0".repeat(40) }));

  assert.throws(() => publishFacts(root), (error) => error instanceof PublishRefused && error.message === "git has no HEAD here, so the publish binding cannot be read");
});

// The wait on the human is no working time: an answer to an asked question records when it was asked and when answered.
const ASKED_AT = "2026-11-16T15:42:30.000Z";
const ANSWERED_AT = "2026-11-16T19:43:50.000Z";
const askedAtPublish = () => ledgerWith({ needsHuman: { gate: "G:task-end", reason: "auto mode is off", seq: 3, askedAt: ASKED_AT } });

test("an-answer-records-when-its-question-was-asked-and-answered", () => {
  const answered = recordAnswer(askedAtPublish(), "G:task-end", "approve", GATES, {}, ANSWERED_AT);

  assert.equal(answered.gates["G:task-end"].askedAt, ASKED_AT);
  assert.equal(answered.gates["G:task-end"].answeredAt, ANSWERED_AT);
});

test("an-approval-from-the-cli-records-when-its-question-was-asked-and-answered", () => {
  const approved = recordApproval(askedAtPublish(), "G:task-end", GATES, {}, ANSWERED_AT);

  assert.deepEqual(approved.gates["G:task-end"], { source: "human-cli", answer: "approve", askedAt: ASKED_AT, answeredAt: ANSWERED_AT });
});

// 15:42:30 to 19:43:50 is 4h 1m 20s.
const FIRST_WAIT = 4 * 3600 + 80;

test("a-redo-keeps-the-wait-of-the-question-it-answered", () => {
  const redone = recordAnswer(askedAtPublish(), "G:task-end", "redo", GATES, {}, ANSWERED_AT);

  assert.equal(waitedSeconds(redone, Date.parse("2026-11-16T23:00:00.000Z")), FIRST_WAIT);
});

test("waited-counts-every-round-of-a-redone-gate", () => {
  const redone = recordAnswer(askedAtPublish(), "G:task-end", "redo", GATES, {}, ANSWERED_AT);
  const askedAgain = { ...redone, needsHuman: { gate: "G:task-end", reason: "auto mode is off", seq: 6, askedAt: "2026-11-16T20:00:00.000Z" } };

  const approved = recordAnswer(askedAgain, "G:task-end", "approve", GATES, {}, "2026-11-16T20:10:00.000Z");

  assert.equal(waitedSeconds(approved, Date.parse("2026-11-16T23:00:00.000Z")), FIRST_WAIT + 600);
});

test("an-approval-over-a-stop-keeps-the-wait-the-stop-answered", () => {
  const stopped = recordAnswer(askedAtPublish(), "G:task-end", "stop", GATES, {}, ANSWERED_AT);

  const approved = recordApproval(stopped, "G:task-end", GATES, {}, "2026-11-16T20:00:00.000Z");

  assert.equal(waitedSeconds(approved, Date.parse("2026-11-16T23:00:00.000Z")), FIRST_WAIT);
});

// ---------- an approval that undoes a redo takes back that redo's note ----------

const askedAt = (gate, attempt) => ledgerWith({ stage: { name: "code-scenarios", status: "done", runId: "r1", attempt }, stages: [{ name: "code-scenarios", status: "done" }], needsHuman: { gate, reason: "the human decides", seq: 3 } });
const sentBack = (asked) => recordAnswer(asked, "G:scenarios", "redo", GATES);
const KEPT = { agent: "all", timestamp: "2026-12-16T09:00:00.000Z", context: "kept", feedback: "keep me", persistent: true };

test("the note a redo leaves is the one the approval undoing it takes back, and only that one", () => {
  const asked = askedAt("G:scenarios", 2);
  const earlier = redoNote(askedAt("G:scenarios", 1), GATES, "an earlier attempt's redo, which restarted", "2026-12-16T09:30:00.000Z");
  const elsewhere = redoNote({ ...asked, needsHuman: { ...asked.needsHuman, gate: "G:task-end" } }, GATES, null, "2026-12-16T09:40:00.000Z");
  const note = redoNote(asked, GATES, "Name the empty order", "2026-12-16T10:00:00.000Z");
  const redone = sentBack(asked);

  const left = withoutRedoNote([KEPT, earlier, note, elsewhere], redone, recordApproval(redone, "G:scenarios", GATES), GATES);

  assert.deepEqual(left, [KEPT, earlier, elsewhere]);
});

test("with no note of the undone redo on file, the guidance stays as it is", () => {
  const redone = sentBack(askedAt("G:scenarios", 2));
  const earlier = redoNote(askedAt("G:scenarios", 1), GATES, null, "2026-12-16T09:30:00.000Z");

  assert.deepEqual(withoutRedoNote([KEPT, earlier], redone, recordApproval(redone, "G:scenarios", GATES), GATES), [KEPT, earlier]);
});

test("an approval that leaves the redo standing keeps its note", () => {
  const asked = askedAt("G:scenarios", 1);
  const note = redoNote(asked, GATES, null, "2026-12-16T10:00:00.000Z");
  const redone = sentBack(asked);

  assert.deepEqual(withoutRedoNote([KEPT, note], redone, recordApproval(redone, "G:task-end", GATES), GATES), [KEPT, note]);
});

// A tick declares a task done, and only pb (pb task end, which leaves the task's record) or the human may declare it. A box
// ticked with no record and no human mark is a declaration pb cannot place, so the auto G:publish hands it to the human.
test("a box ticked with no task record is unreviewed, like a task done by hand", () => {
  const root = mkdtempSync(join(tmpdir(), "gates-unrecorded-tick-"));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  const plan = ["# Plan", "", "## Tasks", "", "### Tracer 1: Orders", "", "#### PR: Widget orders", "", "- [x] **Task 1: List orders**", "- [x] **Task 2: Total orders**", "- [x] **Task 3: Widget refunds**", "  Done by hand: accepted", "- [ ] **Task 4: Widget export**", ""];
  writeFileSync(join(root, "plan.md"), plan.join("\n"));
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ plan: "plan.md", unit: "Widget orders", tasks: [{ title: "Task 1: List orders" }] }));

  assert.deepEqual(handDoneTasks(root), ["Task 2: Total orders", "Task 3: Widget refunds"]);
});
