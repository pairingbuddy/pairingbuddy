// Scenario: one step's failure inside a stage is read and routed in one place (shared-node/step-recovery.mjs). pb's answer
// to a runner call (pb_ran, pb_docs, cli_exit_code, cli_output) is classified there, and each classification names the
// stage's next move: go on, try again with pb's words, hand the test to its RED or the build's end, settle the finish, or
// a stop code. No git, no CLI, no stage script.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  LAST_REFUSAL_PATH, MAX_CUT_OFFS, MAX_LINT_MISSES, STEP_STOPS, STILL_RUNNING_EXIT,
  checkpointRoute, configRoute, finishedIn, firstAndRest, resumedRecord, fixCheckpointOutcome, fixRetryRoute, fixStopReason, lintReportOf, okDoc, okDocs,
  pbAnswered, pbDoc, pbDocs, pbOk, pbRan, pbRefused, refusalOf, refusalRoute, refusalText, refusalWords, resumeAt, returnedRoute,
  rollbackRoute, runStepHalt, sendBackRoute, triesOutRoute, unfinishedRoute, unusableReplyStop,
} from "../../shared-node/step-recovery.mjs";

// pb's record of a call: each command's printed document (null for a refusal), its last exit and words.
const relay = ({ docs = [{ ok: true }], exit = 0, output = "" } = {}) => ({ pb_ran: docs.length, pb_docs: docs, cli_exit_code: exit, cli_output: output });
const refused = (output, docs = [null]) => relay({ docs, exit: 1, output });
const unanswered = { pb_ran: 0, pb_docs: [], cli_exit_code: null, cli_output: "" };

test("pb's record of a call: how much pb answered, what it printed, whether it refused", () => {
  const two = relay({ docs: [{ ok: true, a: 1 }, { ok: true, b: 2 }] });
  assert.equal(pbRan(two), 2);
  assert.equal(pbAnswered(two), true);
  assert.deepEqual(pbDoc(two), { ok: true, b: 2 });
  assert.deepEqual(pbDocs(two), [{ ok: true, a: 1 }, { ok: true, b: 2 }]);
  assert.equal(pbRefused(two), false);
  assert.equal(pbRan(null), 0);
  assert.equal(pbAnswered({ pb_ran: 2, pb_docs: "no" }), false);
  assert.equal(pbDoc(unanswered), null);
  assert.equal(pbRefused(refused("pb: no")), true);
  assert.equal(pbRefused(unanswered), false);
});

test("a document is read only from an answer pb did not refuse", () => {
  assert.equal(pbOk(relay()), true);
  assert.equal(pbOk(refused("pb: no")), false);
  assert.equal(pbOk(undefined), false);
  assert.deepEqual(okDoc(relay({ docs: [{ ok: true, to: "code-tdd" }] })), { ok: true, to: "code-tdd" });
  assert.equal(okDoc(refused("pb: no", [{ ok: true }])), null);
  assert.deepEqual(okDocs(refused("pb: no", [{ ok: true }])), []);
  assert.deepEqual(okDocs(relay({ docs: [{ ok: true, x: 1 }, null] })), [{ ok: true, x: 1 }]);
});

test("a reply the stage cannot go on with is pb's refusal (step-failed) or no answer at all (relay-unread)", () => {
  assert.equal(unusableReplyStop(refused("pb: no")), STEP_STOPS.stepFailed);
  assert.equal(unusableReplyStop(unanswered), STEP_STOPS.relayUnread);
  assert.equal(unusableReplyStop(undefined), STEP_STOPS.relayUnread);
});

test("the stop codes a stage names are the CLI's own stage stop reasons", async () => {
  const { STAGE_STOP_REASONS } = await import("../../shared-node/stop-codes.mjs");
  for (const code of [STEP_STOPS.stepFailed, STEP_STOPS.relayUnread, STEP_STOPS.testsRed, STEP_STOPS.agentBudget]) assert.ok(code in STAGE_STOP_REASONS, code);
  assert.equal(STEP_STOPS.runStopped, "run-stopped");
  assert.equal(STEP_STOPS.lintUnfixed, "lint-unfixed");
});

test("a retry is shown pb's own words, or pointed at pb's kept refusal when pb printed none", () => {
  assert.equal(refusalText("pb: list tests/a.mjs"), "pb: list tests/a.mjs");
  assert.match(refusalText(""), new RegExp(LAST_REFUSAL_PATH.replace(/\./g, "\\.")));
  assert.match(refusalText(undefined), /printed no words/);
  assert.equal(refusalOf(refused("pb: list it")), "pb: list it");
  assert.match(refusalOf(undefined), /printed no words/);
  assert.equal(refusalWords(refused("pb: the hook said no\n")), "the hook said no");
  assert.equal(refusalWords(undefined), "");
});

test("the PR lint's verdict is read only when pb printed one", () => {
  assert.deepEqual(lintReportOf(relay({ docs: [{ ok: true }] })), { ok: true, failures: [] });
  assert.equal(lintReportOf(relay({ docs: [{ ok: true }], exit: 1 })), null);
  assert.deepEqual(lintReportOf(relay({ docs: [{ ok: false, failures: ["title"] }], exit: 1 })), { ok: false, failures: ["title"] });
  assert.equal(lintReportOf(relay({ docs: [{ ok: false }], exit: 1 })), null);
  assert.equal(lintReportOf(unanswered), null);
});

test("a cut-off call runs again from the first command pb did not answer", () => {
  assert.equal(resumeAt(relay({ docs: [{ ok: true }, { ok: true }] }), 2), -1);
  assert.equal(resumeAt(relay({ docs: [{ ok: true }] }), 3), 1);
  assert.equal(resumeAt(unanswered, 2), 0);
  // A refused command ends the call: the runner stops there.
  assert.equal(resumeAt(refused("pb: no", [{ ok: true }, null]), 3), -1);
});

test("a call pb's long job outlived runs its last answered command again, never past the call's end", () => {
  const still = (docs) => relay({ docs, exit: STILL_RUNNING_EXIT, output: "pb: still running: the suite" });
  assert.equal(resumeAt(still([{ ok: true }, null]), 3), 1);
  // Live T8a (2026-12-12): the same words waited on twice count once, so an empty call is never sent.
  assert.equal(resumeAt(still([null, null, null]), 1), 0);
  assert.equal(resumeAt(relay({ docs: [null], exit: STILL_RUNNING_EXIT, output: "other words" }), 2), -1);
  assert.ok(MAX_CUT_OFFS >= 8);
});

test("a call pb stopped the run on, or never answered, halts the stage's step", () => {
  assert.equal(runStepHalt(relay()), null);
  assert.equal(runStepHalt(refused("pb: some refusal")), null);
  assert.equal(runStepHalt(refused("pb: the run stopped: human-stopped")), STEP_STOPS.runStopped);
  assert.equal(runStepHalt(refused("pb: the run has stopped")), STEP_STOPS.runStopped);
  // Only pb's own first words count: a test's output quoted later can say anything.
  assert.equal(runStepHalt(refused("pb: refused\nthe run stopped")), null);
  assert.equal(runStepHalt(unanswered), STEP_STOPS.relayUnread);
});

test("a step's checkpoint: accepted, the run stopped, a retry with pb's words", () => {
  assert.deepEqual(checkpointRoute(relay(), "red"), { route: "accepted" });
  assert.deepEqual(checkpointRoute(refused("pb: list notes.txt or put it back"), "red"), { route: "retry", refusal: "pb: list notes.txt or put it back" });
  assert.deepEqual(checkpointRoute(refused("pb: the run stopped: x"), "refactor-step"), { route: "halt", reason: STEP_STOPS.runStopped });
  assert.deepEqual(checkpointRoute(unanswered, "spike-unit"), { route: "halt", reason: STEP_STOPS.relayUnread });
  assert.match(checkpointRoute(refused(""), "green").refusal, /printed no words/);
});

test("a GREEN pb sent back to RED, or found already covered, ends the GREEN step; other steps only retry on those words", () => {
  const back = refused("pb: send the test back to RED: it may be wrong");
  assert.deepEqual(checkpointRoute(back, "green"), { route: "sent-back", refusal: "pb: send the test back to RED: it may be wrong" });
  assert.deepEqual(checkpointRoute(refused("pb: test t1 is covered: it passed at RED"), "green"), { route: "covered" });
  assert.equal(checkpointRoute(back, "red").route, "retry");
  assert.equal(checkpointRoute(refused("pb: test t1 is covered: x"), "mend").route, "retry");
});

test("a step whose tries ran out: a test goes to the build's end, a mend back to the finish, any other step stops", () => {
  assert.deepEqual(triesOutRoute("red"), { route: "skip-test" });
  assert.deepEqual(triesOutRoute("green"), { route: "skip-test" });
  assert.deepEqual(triesOutRoute("mend"), { route: "give-up" });
  for (const step of ["placeholders", "refactor", "refactor-step", "spike-unit", "config", "returned", "review"]) assert.deepEqual(triesOutRoute(step), { route: "halt", reason: STEP_STOPS.stepFailed }, step);
});

test("an agent's return with nothing in it is tried again; one with something is the step's", () => {
  assert.equal(returnedRoute(null), "retry");
  assert.equal(returnedRoute(undefined), "retry");
  assert.equal(returnedRoute({ gaps: [] }), "accepted");
});

test("a config change: anything but a plain refusal settles the stage's end; a refusal is tried again", () => {
  assert.equal(configRoute(relay()), "settle");
  assert.equal(configRoute(unanswered), "settle");
  assert.equal(configRoute(refused("pb: the run stopped: x")), "settle");
  assert.equal(configRoute(refused("pb: stage code-config cannot finish: y")), "settle");
  assert.equal(configRoute(refused("pb: no stage is active")), "settle");
  assert.equal(configRoute(refused("pb: the commit hook refused the change")), "retry");
});

test("pb's record holds the stage's finish only when pb printed it for this stage", () => {
  assert.equal(finishedIn(relay({ docs: [{ ok: true, finished: true, stage: "code-tdd" }] }), "code-tdd"), true);
  assert.equal(finishedIn(relay({ docs: [{ ok: true, finished: true, stage: "code-tdd" }] }), "code-safety-net"), false);
  assert.equal(finishedIn(relay({ docs: [{ ok: true, finished: true, stage: "code-tdd" }], exit: 1 }), "code-tdd"), false);
  assert.equal(finishedIn(undefined, "code-tdd"), false);
});

test("an end with no finish in it: the run stopped, a red suite, or a stop of pb's refusal or silence", () => {
  assert.deepEqual(unfinishedRoute(refused("pb: the run stopped: x")), { route: "run-held" });
  assert.deepEqual(unfinishedRoute(refused("pb: the tests failed, so nothing was committed")), { route: "suite-red" });
  assert.deepEqual(unfinishedRoute(refused("pb: the tests failed, so the stage cannot finish")), { route: "suite-red" });
  assert.deepEqual(unfinishedRoute(refused("pb: something else")), { route: "stop", reason: STEP_STOPS.stepFailed });
  assert.deepEqual(unfinishedRoute(unanswered), { route: "stop", reason: STEP_STOPS.relayUnread });
  // The tests-failed words only count from pb, not from an answer pb did not refuse.
  assert.deepEqual(unfinishedRoute(relay({ docs: [{ ok: true }], output: "pb: the tests failed, so nothing was committed" })), { route: "stop", reason: STEP_STOPS.relayUnread });
});

test("a send-back for a red suite: the stage it goes to, a stop pb already holds, or the stage's own stop", () => {
  assert.deepEqual(sendBackRoute(relay({ docs: [{ ok: true, to: "code-tdd" }] })), { route: "sent-back", to: "code-tdd" });
  assert.deepEqual(sendBackRoute(relay({ docs: [{ ok: true, stop: "tests-not-built" }] })), { route: "held", reason: STEP_STOPS.stepFailed });
  // A reply that names neither says nothing of the suite.
  assert.deepEqual(sendBackRoute(relay({ docs: [{ ok: true }] })), { route: "stop", reason: STEP_STOPS.relayUnread });
  assert.deepEqual(sendBackRoute(refused("pb: nothing to send back to")), { route: "stop", reason: STEP_STOPS.testsRed });
  assert.deepEqual(sendBackRoute(unanswered), { route: "stop", reason: STEP_STOPS.relayUnread });
});

test("a red check at the start that pb's own commit caused: pb reverted it, or hands its error to a fixer first", () => {
  assert.deepEqual(sendBackRoute(relay({ docs: [{ ok: true, route: "reverted", commit: "abc" }] })), { route: "reverted" });
  assert.deepEqual(sendBackRoute(relay({ docs: [{ ok: true, route: "fix-first", checks: ["npm run typecheck"], why: "`npm run typecheck` fails", output: "TS2322" }] })), { route: "fix-first", checks: ["npm run typecheck"], why: "`npm run typecheck` fails", output: "TS2322" });
  // A fix-first reply that names no check says nothing a fixer could work from.
  assert.deepEqual(sendBackRoute(relay({ docs: [{ ok: true, route: "fix-first" }] })), { route: "stop", reason: STEP_STOPS.relayUnread });
});

test("a lens round ends the stage only on a failed step or an unread reply; a capped fix loop goes on", () => {
  assert.equal(fixStopReason({ stopReason: STEP_STOPS.stepFailed }), STEP_STOPS.stepFailed);
  assert.equal(fixStopReason({ stopReason: STEP_STOPS.relayUnread }), STEP_STOPS.relayUnread);
  assert.equal(fixStopReason({ stopReason: "attempt-cap" }), null);
  assert.equal(fixStopReason({ stopReason: null }), null);
});

test("a fix's checkpoint: lost, red, refused by the hook or for its return, refused otherwise, kept with no change, or committed", () => {
  assert.deepEqual(fixCheckpointOutcome(unanswered), { outcome: "relay-lost" });
  assert.deepEqual(fixCheckpointOutcome(refused("pb: the tests failed, so nothing was committed")), { outcome: "red" });
  assert.deepEqual(fixCheckpointOutcome(refused("pb: the commit hook refused the fix, so nothing was committed")), { outcome: "hook-refused" });
  assert.deepEqual(fixCheckpointOutcome(refused("pb: the fix's return was refused, so nothing was committed")), { outcome: "return-refused" });
  assert.deepEqual(fixCheckpointOutcome(refused("pb: some other refusal")), { outcome: "unjudged", why: "pb refused the fix's checkpoint: some other refusal" });
  assert.deepEqual(fixCheckpointOutcome(relay({ docs: [{ ok: true, committed: false }] })), { outcome: "kept", checked: false });
  assert.equal(fixCheckpointOutcome(relay({ docs: [{ ok: true, committed: true }] })), null);
});

test("a rollback pb refused leaves the group; one with nothing to undo is fine", () => {
  assert.deepEqual(rollbackRoute(relay({ docs: [{ ok: true, failedAttempts: 2 }] })), { ok: true, printed: { ok: true, failedAttempts: 2 } });
  assert.deepEqual(rollbackRoute(refused("pb: none of the paths fix.json lists has changed, so there is nothing to roll back")), { ok: true, printed: null });
  assert.deepEqual(rollbackRoute(refused("pb: k1 was already rolled back, so nothing was touched")), { ok: true, printed: null });
  assert.deepEqual(rollbackRoute(refused("pb: the tree moved")), { ok: false, why: "the tree moved" });
  assert.deepEqual(rollbackRoute(unanswered), { ok: false, why: "pb never answered" });
});

const retry = (over = {}) => fixRetryRoute({ printed: null, failedAttempts: 1, maxAttempts: 5, oneTry: false, blocker: "", blockedBefore: false, groupLintMisses: 0, lintGroup: false, ...over });

test("after a rolled-back fix: try again, until the cap, a one-try group, or a blocker said twice", () => {
  assert.deepEqual(retry(), { next: "retry", failedAttempts: 1, capped: false, blockedBefore: false });
  assert.deepEqual(retry({ failedAttempts: 5 }), { next: "leave", failedAttempts: 5, capped: true, blockedBefore: false });
  assert.deepEqual(retry({ oneTry: true }), { next: "leave", failedAttempts: 1, capped: false, blockedBefore: false });
  assert.deepEqual(retry({ blocker: "needs the test" }), { next: "retry", failedAttempts: 1, capped: false, blockedBefore: true });
  assert.deepEqual(retry({ blocker: "needs the test", blockedBefore: true }), { next: "leave", failedAttempts: 1, capped: false, blockedBefore: true });
});

test("pb's own count and cap win over the loop's", () => {
  assert.deepEqual(retry({ printed: { failedAttempts: 4 } }), { next: "retry", failedAttempts: 4, capped: false, blockedBefore: false });
  assert.deepEqual(retry({ printed: { capped: true } }).next, "leave");
  assert.deepEqual(retry({ printed: { stopped: true } }).capped, true);
  assert.equal(retry({ printed: { failedAttempts: "x" } }).failedAttempts, 1);
});

test("a text that keeps missing the format: the lint group ends the loop, any other group is left", () => {
  assert.equal(retry({ groupLintMisses: MAX_LINT_MISSES, lintGroup: true }).next, "stop-lint-unfixed");
  assert.equal(retry({ groupLintMisses: MAX_LINT_MISSES }).next, "leave");
  assert.equal(retry({ groupLintMisses: MAX_LINT_MISSES - 1, lintGroup: true }).next, "retry");
});

// pb's own side of a refused try (pb checkpoint): what pb does once it has noted the refusal.
const refusalAt = (step, { blocked = false, refused = 1 } = {}) => refusalRoute({ step, blocked, refused, maxTries: 3 });

test("pb's checkpoint after a refused try: a refusal the next try gets, a tidy left as is, or a stop on a blocker said twice", () => {
  assert.equal(refusalAt("red"), "refuse");
  assert.equal(refusalAt("green", { refused: 3 }), "refuse", "a test's step never ends at pb: the stage hands it to the build's end");
  // A cycle's refactor whose fixer twice names what blocks it is a tidy left as is, never a stop.
  assert.equal(refusalAt("refactor", { blocked: true }), "leave-blocked");
  // A tidy refused on every try the stage gives it is left as is: a cycle's refactor, and a refactoring task's step.
  assert.equal(refusalAt("refactor", { refused: 3 }), "leave-refused");
  assert.equal(refusalAt("refactor-step", { refused: 3 }), "leave-refused");
  assert.equal(refusalAt("refactor-step", { refused: 2 }), "refuse");
  // Any other step that twice names its blocker stops: no third try clears what only another step or the human can.
  assert.equal(refusalAt("red", { blocked: true }), "stop-blocked");
  assert.equal(refusalAt("placeholders", { blocked: true }), "stop-blocked");
  assert.equal(refusalAt("refactor-step", { blocked: true, refused: 1 }), "stop-blocked");
});

// A step's command and the commands that ride with it (a cycle's snapshot after its GREEN checkpoint) are read apart.
test("firstAndRest reads the step's command apart from the commands that rode with it", () => {
  const green = { ok: true, step: "green" };
  const snapshot = { ok: true, paths: ["CLAUDE.md"] };

  const both = firstAndRest(relay({ docs: [green, snapshot] }));
  const snapshotRefused = firstAndRest(refused("pb: no open unit", [green, null]));
  const checkpointRefused = refused("pb: the tests failed");

  assert.deepEqual([pbDoc(both.first), pbOk(both.first), pbDoc(both.rest)], [green, true, snapshot]);
  assert.deepEqual([checkpointRoute(snapshotRefused.first, "green").route, pbRefused(snapshotRefused.rest), pbDoc(snapshotRefused.rest)], ["accepted", true, null]);
  assert.deepEqual(firstAndRest(checkpointRefused), { first: checkpointRefused, rest: null }, "pb never got to the rest");
});

test("resumedRecord keeps what pb answered before a cut and adds the rerun's record of the rest", () => {
  const green = { ok: true, step: "green" };
  const snapshot = { ok: true, paths: [] };
  const rerun = relay({ docs: [snapshot] });

  assert.deepEqual(resumedRecord(relay({ docs: [green] }), 1, rerun), { ...rerun, pb_ran: 2, pb_docs: [green, snapshot] });
  assert.equal(resumedRecord(unanswered, 0, rerun), rerun, "nothing answered before the cut");
  assert.deepEqual(resumedRecord(relay({ docs: [green, { ok: true, running: true }] }), 1, rerun).pb_docs, [green, snapshot], "a still-running answer does not stand");
});
