// Scenario: no counted retry is shown but not enforced. Every cap pb counts a retry against has one pure rule that says
// whether one more try may go, and at the cap that rule says no (live, 2026-12-17: a stage's stop said "rerun 3 of 3", and
// after pb stage fail pb status offered its attempt 4). The table lists every cap; a new counted retry joins it with its rule.
// The wiring of each rule into the paths that offer or start the next try is tested beside the path (named per row).
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AUTO_RETRIES, CONFLICT_TASKS, FAILED_BLOCKS, LOOP_LIMIT, MEND_ASKS, PARK, PERMISSION_RETRIES, PUBLISH_TRIES, REWORKS_IN_ROW, SEND_BACKS, STAGE_TRIES, SUITE_MENDS,
  autoDecide, conflictRoute, doneSendBackMayGo, edgeSendBackMayGo, failedBlockMayGo, holdFrom, loopWhy, mendAskMayGo, permissionRetryMayGo, publishTriesLeft, retryLater,
  reworkMayOpen, sendBackMayGo, stageTriesLeft, suiteMendMayOpen, triesSpentAt, withStageTry, CYCLE_LIMIT, CHAIN_CAP,
} from "../../shared-node/auto-route.mjs";
import { MAX_FIX_UNDOS, MAX_TRIES, stallAfter, stalledTries } from "../../shared-node/limits.mjs";
import { MAX_LINT_MISSES, fixRetryRoute, progressLine, refusalRoute, triesAfter } from "../../shared-node/step-recovery.mjs";
import { failingCount } from "../../shared-node/run-summary.mjs";
import { rolledBackCount } from "../../shared-node/stage-run.mjs";
import { MAX_STALLED_RUNS, nextStalledRuns, watchDecision } from "../../shared-node/watch.mjs";
import { capHolds } from "../../shared-node/unfinished-cap.mjs";

const noFacts = { crashed: undefined, crashDetail: null, silentStage: null, goOnGate: null, answered: undefined, held: null, needsHuman: null, humanLine: false, refusal: () => undefined };
const fix = { printed: null, oneTry: false, blocker: "", blockedBefore: false, groupLintMisses: 0, lintGroup: false };

// [cap, its size, may one more go below the cap, may one more go at the cap, where the paths that offer the next try are tested]
const CAPS = [
  ["stage tries", STAGE_TRIES, () => stageTriesLeft({ failed: STAGE_TRIES - 1 }) > 0, () => stageTriesLeft({ failed: STAGE_TRIES }) > 0, "stage-tries-cli.test.mjs"],
  ["publish tries", PUBLISH_TRIES, () => publishTriesLeft(PUBLISH_TRIES - 1) > 0, () => publishTriesLeft(PUBLISH_TRIES) > 0, "publish-retry-stop.test.mjs"],
  ["red-suite Mend tasks", SUITE_MENDS, () => suiteMendMayOpen(SUITE_MENDS - 1), () => suiteMendMayOpen(SUITE_MENDS), "unit-end-routes.test.mjs"],
  ["conflict Mend tasks", CONFLICT_TASKS, () => conflictRoute({ tried: CONFLICT_TASKS - 1, hasPlan: true }).do !== PARK, () => conflictRoute({ tried: CONFLICT_TASKS, hasPlan: true }).do !== PARK, "conflict-route.test.mjs"],
  ["send-backs to one stage", SEND_BACKS, () => sendBackMayGo(Array(SEND_BACKS - 1).fill({ to: "code-scenarios" }), "code-scenarios"), () => sendBackMayGo(Array(SEND_BACKS).fill({ to: "code-scenarios" }), "code-scenarios"), "pb-stage.test.mjs"],
  ["red-suite mend asks", MEND_ASKS, () => mendAskMayGo(MEND_ASKS - 1), () => mendAskMayGo(MEND_ASKS), "red-suite-mend.test.mjs"],
  ["reworks in a row", REWORKS_IN_ROW, () => reworkMayOpen(REWORKS_IN_ROW), () => reworkMayOpen(REWORKS_IN_ROW + 1), "rework-cap-cli.test.mjs"],
  ["pb's own retries of a parked unit", AUTO_RETRIES, () => retryLater({ selfFault: true, autoRetries: AUTO_RETRIES - 1 }), () => retryLater({ selfFault: true, autoRetries: AUTO_RETRIES }), "parking-rule.test.mjs"],
  ["fix undos", MAX_FIX_UNDOS, () => fixRetryRoute({ ...fix, failedAttempts: MAX_FIX_UNDOS - 1, maxAttempts: MAX_FIX_UNDOS }).next === "retry", () => fixRetryRoute({ ...fix, failedAttempts: MAX_FIX_UNDOS, maxAttempts: MAX_FIX_UNDOS }).next === "retry", "pb-rollback-cap.test.mjs"],
  ["lint misses in a fix group", MAX_LINT_MISSES, () => fixRetryRoute({ ...fix, failedAttempts: 0, maxAttempts: MAX_FIX_UNDOS, groupLintMisses: MAX_LINT_MISSES - 1 }).next === "retry", () => fixRetryRoute({ ...fix, failedAttempts: 0, maxAttempts: MAX_FIX_UNDOS, groupLintMisses: MAX_LINT_MISSES }).next === "retry", "step-recovery.test.mjs"],
  ["refused tidy tries", MAX_TRIES, () => refusalRoute({ step: "refactor", blocked: false, refused: MAX_TRIES - 1, maxTries: MAX_TRIES }) === "refuse", () => refusalRoute({ step: "refactor", blocked: false, refused: MAX_TRIES, maxTries: MAX_TRIES }) === "refuse", "step-recovery.test.mjs"],
  ["loop guard tellings", LOOP_LIMIT, () => loopWhy({ fingerprint: "a", count: LOOP_LIMIT - 1 }, "a") === null, () => loopWhy({ fingerprint: "a", count: LOOP_LIMIT }, "a") === null, "never-stop.test.mjs"],
  ["a cycle between states", CYCLE_LIMIT, () => loopWhy({ fingerprint: "b", history: Array(CYCLE_LIMIT - 1).fill("a") }, "a") === null, () => loopWhy({ fingerprint: "b", history: Array(CYCLE_LIMIT).fill("a") }, "a") === null, "failure-pattern.test.mjs"],
  ["tellings with no commit", CHAIN_CAP, () => loopWhy({ fingerprint: "b", head: "h", sinceHead: CHAIN_CAP - 1 }, "a", "h") === null, () => loopWhy({ fingerprint: "b", head: "h", sinceHead: CHAIN_CAP }, "a", "h") === null, "failure-pattern.test.mjs"],
  ["stalled watch runs", MAX_STALLED_RUNS, () => watchDecision({ failure: null, now: 0, stalledRuns: MAX_STALLED_RUNS - 1 }).do === "resume", () => watchDecision({ failure: null, now: 0, stalledRuns: MAX_STALLED_RUNS }).do === "resume", "headless-wait.test.mjs"],
  ["permission-denied retries", PERMISSION_RETRIES, () => permissionRetryMayGo(PERMISSION_RETRIES - 1), () => permissionRetryMayGo(PERMISSION_RETRIES), "never-stop-audit.test.mjs"],
  ["Stop hook blocks while it fails", FAILED_BLOCKS, () => failedBlockMayGo(FAILED_BLOCKS - 1), () => failedBlockMayGo(FAILED_BLOCKS), "never-stop-audit.test.mjs"],
  ["unfinished units", 3, () => !capHolds({ count: 2, cap: 3 }), () => !capHolds({ count: 3, cap: 3 }), "finish-before-start.test.mjs"],
];

for (const [name, size, belowGoes, atGoes] of CAPS) {
  test(`cap: ${name} (${size}) lets one more go below it and none at it`, () => {
    assert.ok(Number.isInteger(size) && size > 0);
    assert.equal(belowGoes(), true, `${name}: below the cap one more goes`);
    assert.equal(atGoes(), false, `${name}: at the cap none goes`);
  });
}

test("every cap row names the test file that wires its rule into the paths that offer the next try", async () => {
  const { existsSync } = await import("node:fs");
  for (const [name, , , , file] of CAPS) assert.ok(existsSync(new URL(`./${file}`, import.meta.url)), `${name}: ${file}`);
});

// ---------- the stage's tries: the cap of the live gap ----------

const stopped = holdFrom({ ...noFacts, held: { code: "step-failed", text: "a step failed" } });

test("stage tries: a stop on a try with tries left is rerun; the stop of the last try is set aside, never rerun past the cap", () => {
  // failed counts the runs pb stage fail closed before this one; the stop standing now is the run's own.
  for (let failed = 0; failed < STAGE_TRIES - 1; failed += 1) assert.deepEqual(autoDecide({ hold: stopped, clears: failed, park: null }), { do: "retry" }, `try ${failed + 1}`);
  assert.deepEqual(autoDecide({ hold: stopped, clears: STAGE_TRIES - 1, park: null }), { do: "park", spent: true });
  assert.deepEqual(autoDecide({ hold: stopped, clears: STAGE_TRIES + 2, park: "park" }), { do: "park", spent: true });
});

test("stage tries: a stage that failed on each of its tries, its stop already cleared, starts no further attempt", () => {
  const failedStage = (failed) => ({ stage: { name: "code-config", status: "failed", attempt: failed }, stopsCleared: { "code-config": failed } });
  assert.equal(triesSpentAt(failedStage(STAGE_TRIES - 1), "code-config"), false);
  assert.equal(triesSpentAt(failedStage(STAGE_TRIES), "code-config"), true);
  assert.equal(triesSpentAt(failedStage(STAGE_TRIES + 1), "code-config"), true, "a run already past its cap (attempt 4 offered) is held too");
  assert.equal(triesSpentAt(failedStage(STAGE_TRIES), "code-tdd"), false, "another stage's tries are its own");
  assert.equal(triesSpentAt({ ...failedStage(STAGE_TRIES), stage: { name: "code-config", status: "redo", attempt: 3 } }, "code-config"), false, "the human's redo is no failed try");
  const spent = holdFrom({ ...noFacts, spent: { stage: "the config check", tries: STAGE_TRIES } });
  assert.equal(spent.kind, "tries-spent");
  assert.deepEqual(autoDecide({ hold: spent, clears: STAGE_TRIES, park: null }), { do: "park", spent: true });
});

test("watch: a run that ended on an API failure keeps the stalled count it had, so outages between stalled runs cannot reset the cap", () => {
  assert.equal(nextStalledRuns({ stalledRuns: 2, failure: { error: "overloaded" }, moved: false }), 2);
  assert.equal(nextStalledRuns({ stalledRuns: 2, failure: null, moved: false }), 3);
  assert.equal(nextStalledRuns({ stalledRuns: 2, failure: null, moved: true }), 0);
  assert.equal(nextStalledRuns({ stalledRuns: 2, failure: { error: "overloaded" }, moved: true }), 0);
});

// ---------- a cap stops loops, not work (shared-node/limits.mjs stalledTries) ----------
// Live: the safety net sent the build back with 4 failing places, each try fixed some, and the pane said "try 2 of 3",
// heading for a stop. One rule for every cap: only a try that made no progress counts toward it.

const SHRINKING = [4, 3, 2, 1, 0];
const STUCK = [2, 2, 2];
const prefixes = (counts) => counts.map((_, i) => counts.slice(0, i + 1));

test("progress: tries whose failures go 4, 3, 2, 1, 0 never reach a cap; three stuck at 2 reach it, as before", () => {
  for (const tries of prefixes(SHRINKING)) assert.ok(stalledTries(tries) < MAX_TRIES, `${tries}`);
  assert.equal(stalledTries(STUCK), MAX_TRIES);
  assert.equal(stalledTries([null, null, null]), MAX_TRIES, "a try with no count made no progress");
  assert.equal(stalledTries([4, 3, 5, 4, 5]), MAX_TRIES, "progress is fewer than the best before, so a count that swings runs out");
});

test("progress: every counted cap lets tries that make progress go on, and stops stuck ones", () => {
  const sent = (to, opens) => opens.map((open, seq) => ({ from: "code-safety-net", to, seq, open }));
  // Send-backs: each carries what it left open; the one asked now goes while the series makes progress.
  for (const opens of prefixes(SHRINKING)) {
    const [before, open] = [opens.slice(0, -1), opens.at(-1)];
    assert.equal(sendBackMayGo(sent("code-tdd", before), "code-tdd", open), true, `send-back ${opens}`);
    assert.equal(edgeSendBackMayGo({ sentBack: sent("code-tdd", before), open }), true, `edge ${opens}`);
    assert.equal(doneSendBackMayGo({ sent: sent("code-safety-net", before), open }), true, `done ${opens}`);
  }
  assert.equal(sendBackMayGo(sent("code-tdd", [2]), "code-tdd", 2), false);
  assert.equal(edgeSendBackMayGo({ sentBack: sent("code-tdd", [2]), open: 2 }), false);
  assert.equal(doneSendBackMayGo({ sent: sent("code-safety-net", [2]), open: 2 }), false);
  // Stage tries: each failed run carries what it left failing.
  const failedRuns = (counts) => counts.reduce((ledger, failing) => withStageTry(ledger, "code-tdd", failing), { stage: { name: "code-tdd", status: "failed", attempt: 1 } });
  for (const counts of prefixes(SHRINKING)) assert.equal(triesSpentAt(failedRuns(counts), "code-tdd"), false, `stage ${counts}`);
  assert.equal(triesSpentAt(failedRuns(STUCK), "code-tdd"), true);
  // Fix undos: a kept fix closes its group's findings, so the undos before it no longer count.
  const fixKey = (n) => `code-safety-net.fix.g${n}.r${100 + n}.a1`;
  const fixes = (kinds) => ({
    stage: { name: "code-safety-net", attempt: 1 },
    checkpoints: kinds.map((_, i) => ({ step: "fix", stage: "code-safety-net", attempt: 1, key: fixKey(i + 1) })),
    fixes: { rollbacks: kinds.flatMap((kind, i) => (kind === "undone" ? [{ key: fixKey(i + 1), kind: "commit" }] : [])) },
  });
  assert.equal(rolledBackCount(fixes(["undone", "undone", "kept", "undone"]), "code-safety-net", { sinceKept: true }), 1);
  assert.equal(rolledBackCount(fixes(["undone", "undone", "undone"]), "code-safety-net", { sinceKept: true }), 3);
});

test("progress: a step's refused try that left fewer failing tests starts its tries over, in pb and in the stage", () => {
  const refusal = (failing) => `pb: the test fails. Its output:\n${Array.from({ length: failing }, (_, i) => `FAILED tests/test_a.py::t${i}`).join("\n")}`;
  assert.equal(failingCount(refusal(4)), 4);
  assert.equal(failingCount("pb: the row is named another way"), null);
  let tries = 0;
  let state;
  for (const failing of SHRINKING.slice(0, -1)) {
    state = stallAfter(state, failingCount(refusal(failing)));
    tries = triesAfter(tries, `${refusal(failing)}${progressLine(state)}`);
    assert.ok(tries < MAX_TRIES, `${failing} failing`);
    assert.equal(tries, state.stalled, "the stage counts as pb does");
  }
  assert.equal(triesAfter(1, `pb: refused${progressLine(stallAfter(stallAfter(undefined, 2), 2))}`), 2, "no progress counts");
});
