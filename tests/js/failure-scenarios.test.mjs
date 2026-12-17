// Scenario: every failure the chaos nights and the never-stop audit (2026-12-13) threw at a run, as a unit test of the one
// failure pattern (shared-node/auto-route.mjs) and the parking rule it hands set-aside units to (shared-node/parking.mjs).
// A night's promise is the sum of these steps: each failure is classified and routed, the turn never ends or asks while
// work can move, a unit set aside lets the independent work go on, and the night ends at one queue. No git, no CLI.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  STAGE_TRIES, AUTO_RETRIES, LOOP_LIMIT, STAGE_SILENT_MS,
  autoDecide, autoTurnEnd, forcedPark, holdFrom, isSelfFault, isWeighed, loopHoldFrom, retryLater, stageSilentAt, workCanMove,
} from "../../shared-node/auto-route.mjs";
import { parkingStep } from "../../shared-node/parking.mjs";
import { parsePlan, planStep, stepPastHumans } from "../../shared-node/plan.mjs";
import { writtenDuring } from "../../shared-node/leftovers.mjs";

const noFacts = { crashed: undefined, crashDetail: null, silentStage: null, goOnGate: null, answered: undefined, held: null, needsHuman: null, humanLine: false, refusal: () => undefined };

// What the run does with one hold, rerun after rerun, the way next-action and pb stage fail play it: the decisions in order
// until the hold leaves the stage (park or wait).
function playOut(hold, park) {
  const steps = [];
  for (let clears = 0; clears <= STAGE_TRIES; clears += 1) {
    const decided = autoDecide({ hold, clears, park });
    steps.push(decided.do);
    if (decided.do !== "retry") break;
  }
  return steps;
}

// A unit set aside for pb's own failure is taken up again AUTO_RETRIES times, then waits on the human.
function laterTries(entry) {
  let tries = 0;
  for (let e = { ...entry }; retryLater(e); e = { ...e, autoRetries: (e.autoRetries ?? 0) + 1 }) tries += 1;
  return tries;
}

// A stage runs STAGE_TRIES times: the first run and STAGE_TRIES - 1 reruns, then its unit is set aside.
const AFTER_RERUNS = [...Array(STAGE_TRIES - 1).fill("retry"), "park"];

for (const [fault, facts] of [
  ["a stage that crashes (pb-crash)", { crashed: "stage finish", crashDetail: "boom", held: { code: "pb-crash", text: "boom" } }],
  ["a runner whose reply pb cannot read (relay-unread)", { held: { code: "relay-unread", text: "the runner's reply did not read" } }],
  ["a step that fails (step-failed)", { held: { code: "step-failed", text: "a step failed" } }],
  ["a stage out of agents (agent-budget)", { held: { code: "agent-budget", text: "out of agents" } }],
  ["a check pb could not run (check-failed)", { held: { code: "check-failed", text: "the check failed" } }],
]) {
  test(`chaos: ${fault} is rerun ${STAGE_TRIES - 1} times, then its unit is set aside as pb's own failure and taken up again later`, () => {
    const hold = holdFrom({ ...noFacts, ...facts });
    assert.deepEqual(playOut(hold, "park"), AFTER_RERUNS);
    assert.equal(isSelfFault(hold), true);
    assert.equal(laterTries({ selfFault: true }), AUTO_RETRIES);
  });
}

test("chaos: a stage stopped on its last try with no other work to go on is set aside for the human's decision, never rerun", () => {
  const hold = holdFrom({ ...noFacts, held: { code: "step-failed", text: "a step failed" } });
  assert.deepEqual(autoDecide({ hold, clears: STAGE_TRIES - 1, park: null }), { do: "park", spent: true });
});

test("audit: a workflow that ends without finishing or stopping is a dead stage after the silence limit, and is rerun like a crash", () => {
  const ledger = { stop: null, stage: { name: "code-tdd", status: "active", runId: "wf_1", transcriptDir: "/t" } };
  assert.equal(stageSilentAt(ledger, 1_000, 1_000 + STAGE_SILENT_MS / 2), false, "a quiet stage is still running");
  const silent = stageSilentAt(ledger, 1_000, 1_000 + STAGE_SILENT_MS + 1);
  assert.equal(silent, true);
  assert.equal(isWeighed({ hasLedger: true, silent }), true, "a dead stage is weighed even though nothing else holds the run");
  const hold = holdFrom({ ...noFacts, silentStage: "the build" });
  assert.equal(hold.kind, "dead-stage");
  assert.deepEqual(playOut(hold, "park"), AFTER_RERUNS);
});

test("audit: four dead workflows in a row still never end the night: past the reruns the unit is set aside and other work goes on", () => {
  const hold = holdFrom({ ...noFacts, silentStage: "the build" });
  assert.equal(autoDecide({ hold, clears: 4, park: "park" }).do, "park");
  assert.deepEqual(forcedPark(hold), { kind: "decision", why: hold.why }, "set aside as a decision the parking rule would not see on its own");
});

test("audit: a red full suite is run again before its unit is set aside: one flaky run must not end the night", () => {
  const hold = holdFrom({ ...noFacts, held: { code: "tests-red", text: "the full suite failed" } });
  assert.equal(autoDecide({ hold, clears: 0, park: "park" }).do, "retry");
});

test("audit: the files pb's own test run wrote are pb's, never the human's changes", () => {
  const before = { "src.mjs": "a" };
  const after = { "src.mjs": "a", "coverage.xml": "c1", ".pytest_cache/x": "p" };
  assert.deepEqual(writtenDuring(before, after, new Set()), [".pytest_cache/x", "coverage.xml"]);
  assert.deepEqual(writtenDuring(before, after, new Set(["coverage.xml"])), [".pytest_cache/x"], "a file a step listed is that step's");
});

test("chaos: while any hold can be routed, the Stop hook blocks the turn's end and the gate denies a question", () => {
  const moving = { running: false, action: "Run pb stage fail to clear it", owner: null, humanHolds: false };
  assert.equal(workCanMove(moving, "s"), true);
  assert.equal(autoTurnEnd({ run: moving, sessionId: "s", count: 1 }), "block");
});

test("chaos: a running stage is a wait, not a step: the turn may end and its completion starts the next one", () => {
  const running = { running: true, action: "wait", owner: null, humanHolds: false };
  assert.equal(workCanMove(running, "s"), false);
  assert.equal(autoTurnEnd({ run: running, sessionId: "s", count: 1 }), "end");
});

test("chaos: a session told the same step on the same state again and again is in a loop: the unit is set aside, never told for ever", () => {
  const marker = { fingerprint: "f", count: LOOP_LIMIT, action: "run pb publish" };
  const hold = loopHoldFrom(marker, "f");
  assert.equal(hold.kind, "loop");
  assert.equal(autoDecide({ hold, clears: 0, park: "park" }).do, "park");
  assert.equal(autoTurnEnd({ run: { running: false, action: "x", owner: null, humanHolds: false }, sessionId: "s", count: 2 * LOOP_LIMIT + 1 }), "stall");
});

// The chaos plan: Export (finished, at its publish), Import (depends on Export), Report (independent).
test("chaos: a unit set aside on a decision holds up the units that depend on it, never the independent ones", () => {
  const exportWaits = { id: "e", unit: "Export", kind: "decision", waiting: true, approved: false, needsWork: false, parent: null };
  assert.deepEqual(parkingStep({ active: { unit: "Export", kind: "decision", waiting: true }, entries: [], planNext: { unit: "Report", chain: [] } }), { do: "park" });
  assert.equal(parkingStep({ active: null, entries: [exportWaits], planNext: { unit: "Import", chain: ["Export"] } })?.do, "wait", "Import waits on Export's decision");
  assert.deepEqual(parkingStep({ active: null, entries: [exportWaits], planNext: { unit: "Report", chain: [] } }), { do: "plan-next" }, "Report goes on");
});

test("audit: a unit set aside on a review decision with its code green does not hold up the units that depend on it", () => {
  const exportGreen = { id: "e", unit: "Export", kind: "decision", waiting: true, green: true, approved: false, needsWork: false, parent: null };
  assert.deepEqual(parkingStep({ active: null, entries: [exportGreen], planNext: { unit: "Import", chain: ["Export"] } }), { do: "plan-next" });
});

test("audit: a unit set aside for pb's own failure is taken up again only once no other work is left", () => {
  const retry = { id: "r", unit: "Import", kind: "decision", waiting: false, retryLater: true, approved: false, needsWork: false, parent: null };
  assert.deepEqual(parkingStep({ active: null, entries: [retry], planNext: { unit: "Report", chain: [] } }), { do: "plan-next" });
  assert.deepEqual(parkingStep({ active: null, entries: [retry], planNext: null }), { do: "switch", id: "r" });
});

test("chaos: with nothing left that can go on, the night ends at one queue of every unit waiting on the human", () => {
  const entries = [
    { id: "a", unit: "Export", kind: "publish", waiting: true, approved: false, needsWork: false, parent: null },
    { id: "b", unit: "Import", kind: "decision", waiting: true, approved: false, needsWork: false, parent: null },
  ];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: null }), { do: "wait", waiting: ["a", "b"] });
  const hold = holdFrom({ ...noFacts, needsHuman: { gate: "G:publish", reason: "approve" } });
  assert.equal(autoDecide({ hold, clears: 0, park: null }).do, "wait");
});

test("audit: past two [HUMAN] units in a row, the plan's next independent unit is found and built", () => {
  const { units } = parsePlan([
    "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
    "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
    "#### PR: Sign one", "", "- [ ] **Task H1: [HUMAN] Sign off one**", "", "  Sign it.", "",
    "#### PR: Sign two", "", "- [ ] **Task H2: [HUMAN] Sign off two**", "", "  Sign it.", "",
    "#### PR: Report", "", "- [ ] **Task C**", "", "  Add the report.", "",
  ].join("\n"));
  const context = { plan: "plan.md", openUnit: null, parked: ["Export"] };
  const { stop } = planStep(units, context);
  assert.equal(stop.reason, "human");
  const past = stepPastHumans(units, context, stop);
  assert.equal(past.next?.unit, "Report");
  assert.deepEqual(past.humans.map(({ unit }) => unit), ["Sign one", "Sign two"]);
});

test("chaos: the human's own stop and an unreadable run are the only holds no route moves", () => {
  for (const facts of [{ answered: { answer: "stop", gate: "the publish gate" } }, { goOnGate: "the publish gate" }, { held: { code: "human-stopped", text: "the human stopped it" } }, { held: { code: "gate-off", text: "a guard is off" } }]) {
    assert.equal(autoDecide({ hold: holdFrom({ ...noFacts, ...facts }), clears: 0, park: "park" }).do, "wait", JSON.stringify(facts));
  }
  assert.equal(autoDecide({ hold: { kind: "unreadable", why: "x" }, clears: 0, park: "park" }).do, "wait");
});

test("soak: every stop code is either a decision for the human or pb unable to go on, never both", async () => {
  const { CANNOT_GO_ON_STOPS, DECISION_STOPS, STOP_CODES } = await import("../../shared-node/stop-codes.mjs");
  for (const code of STOP_CODES) assert.equal(Number(DECISION_STOPS.includes(code)) + Number(CANNOT_GO_ON_STOPS.includes(code)), 1, code);
});

test("chaos: a review's style point is accepted, a real problem and a loss-of-work problem are decisions", async () => {
  const { isDecisionFinding, losesWorkFinding } = await import("../../shared-node/gates.mjs");
  const style = { severity: "medium", kind: "fix-here", title: "Usage test depends on wording" };
  const real = { severity: "medium", kind: "risk", title: "Rerun drops a line" };
  const losing = { severity: "medium", kind: "risk", title: "Cleanup deletes an unmerged branch", loses_work: true };
  assert.deepEqual([style, real, losing].map(isDecisionFinding), [false, true, true]);
  assert.deepEqual([style, real, losing].map(losesWorkFinding), [false, false, true]);
});

test("chaos: a loss-of-work problem the review left is reworked by pb once, then it is the human's", async () => {
  const { AUTO_REWORK_ANSWER, losingDoubts } = await import("../../shared-node/gates.mjs");
  const losing = [{ title: "Cleanup deletes an unmerged branch", claim: "branch -D runs on a missing sha", loses_work: true }];
  const first = losingDoubts(losing, new Set(), "Task B");
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].autoAnswer, AUTO_REWORK_ANSWER, "pb answers rework the first time");
  assert.equal(first.autoReworked.length, 1);
  const again = losingDoubts(losing, new Set(first.autoReworked), "Task B");
  assert.equal(again.items[0].autoAnswer, undefined, "the second time it waits for the human");
  assert.deepEqual(again.autoReworked, []);
  assert.match(again.items[0].ambiguity, /pb's own rework did not fix it/);
});

test("chaos: a base merge that conflicts gets a task that resolves it, up to its tries, then it is the human's", async () => {
  const { CONFLICT_TASKS, conflictMendTask, mergeNeedingTask } = await import("../../shared-node/unit-end.mjs");
  const merge = { sha: "abcdef1234567", target: "origin/main", files: ["same.txt"] };
  const task = conflictMendTask("Export", 1, merge);
  assert.match(task.title, /^Mend 1 in Export: resolve the conflicts the merge of origin\/main left at abcdef1/);
  assert.match(task.text, /same\.txt/);
  assert.equal(mergeNeedingTask([merge], []), merge, "no task yet: one is added");
  assert.equal(mergeNeedingTask([merge], [{ title: task.title, checked: false }]), null, "one is open: nothing more");
  const tried = Array.from({ length: CONFLICT_TASKS }, (_, i) => ({ title: conflictMendTask("Export", i + 1, merge).title, checked: true }));
  assert.equal(mergeNeedingTask([merge], tried), null, "past its tries: the human's");
});
