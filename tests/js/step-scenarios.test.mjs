// Scenario: every live failure the soak test and the stop-family matrices replayed through whole stages (2026-12-01 to
// 2026-12-13), as a unit test of the rule that routes it. A stage's step is pb's answer read and routed by
// shared-node/step-recovery.mjs (try again with pb's words, hand a test to its RED or the build's end, settle the finish,
// or a stop); the unit's end is the pure rules of unit-end, questions, parking and stacking. pb's own refusal of each
// mistake (an unlisted file, a test's own file at GREEN, a broken older test) is tested once per rule at the CLI, in the
// files the PR body maps; here is what the stage and the run then do with it. No git, no CLI, no stage script.
import { test } from "node:test";
import assert from "node:assert/strict";

import { MAX_TRIES } from "../../shared-node/limits.mjs";
import {
  MAX_LINT_MISSES, STEP_STOPS, STILL_RUNNING_EXIT,
  checkpointRoute, finishedIn, fixCheckpointOutcome, fixRetryRoute, fixStopReason, okDoc, refusalRoute, resumeAt, returnedRoute,
  rollbackRoute, runStepHalt, sendBackRoute, triesOutRoute, unfinishedRoute, unusableReplyStop,
} from "../../shared-node/step-recovery.mjs";
import { CANNOT_GO_ON_STOPS, DECISION_STOPS, TESTS_NOT_BUILT } from "../../shared-node/stop-codes.mjs";
import { settleFlaky } from "../../shared-node/flaky.mjs";
import { namesTest } from "../../shared-node/test-run.mjs";
import { projectEnv } from "../../shared-node/child-env.mjs";
import { isLongVerb, JOB_ENV } from "../../shared-node/long-job.mjs";
import { commitsOutsideTasks } from "../../shared-node/publish.mjs";
import { addQuestions, answerQuestion, answeredQuestions, reworkTask, settleQuestion } from "../../shared-node/questions.mjs";
import { CONFLICT_TASKS, conflictMendTask, failedSuiteNeedingTask, mendTask, mergeNeedingTask } from "../../shared-node/unit-end.mjs";
import { parsePlan, planStep } from "../../shared-node/plan.mjs";
import { parkingStep } from "../../shared-node/parking.mjs";
import { stackFor } from "../../shared-node/stack.mjs";
import { isDecisionFinding, losesWorkFinding, losingDoubts } from "../../shared-node/gates.mjs";

// pb's record of a runner call.
const ok = (doc = { ok: true }) => ({ pb_ran: 1, pb_docs: [doc], cli_exit_code: 0, cli_output: "" });
const refused = (words) => ({ pb_ran: 1, pb_docs: [null], cli_exit_code: 1, cli_output: `pb: ${words}` });
const unanswered = { pb_ran: 0, pb_docs: [], cli_exit_code: null, cli_output: "" };

// One step's life in a stage, as code-tdd's untilAccepted plays it: each try's checkpoint answer routed in turn, until one
// is not a retry or the tries run out. Returns the routes and how the step ended.
function playStep(step, answers) {
  const routes = [];
  for (let tries = 0; tries < MAX_TRIES; tries += 1) {
    const routed = checkpointRoute(answers[tries] ?? ok(), step);
    routes.push(routed.route);
    if (routed.route !== "retry") return { routes, end: routed.route, routed };
  }
  return { routes, end: triesOutRoute(step).route };
}

// pb's side: what the checkpoint does with each refused try of one step, counting them as pb's ledger does.
function playRefusals(step, blockers) {
  return blockers.map((blocker, i) => refusalRoute({ step, blocked: blocker && i > 0 && blockers[i - 1], refused: i + 1, maxTries: MAX_TRIES }));
}

// ---------- one step: what the soak replayed ----------

test("soak: a task whose agents do their job: every step's checkpoint is accepted and the stage's finish is read as done", () => {
  for (const step of ["placeholders", "red", "green", "refactor", "mend"]) assert.deepEqual(playStep(step, []), { routes: ["accepted"], end: "accepted", routed: { route: "accepted" } }, step);
  assert.equal(finishedIn(ok({ ok: true, finished: true, stage: "code-tdd" }), "code-tdd"), true);
});

test("soak: a GREEN that also writes a file it never lists: pb puts the file away and commits the step, so it stands", () => {
  // pb's side: tests/js/stage-leaves-no-edits.test.mjs. The stage reads the commit as accepted.
  assert.equal(playStep("green", [ok({ ok: true, paths: ["src.mjs"] })]).end, "accepted");
});

test("soak: a RED that rewrites a shared fixture and breaks an older test outside the task is tried again with pb's words, and lands", () => {
  const words = "the tests the task already closed fail: tests/b.mjs::older. Put back what broke it";
  const { routes, end } = playStep("red", [refused(words), ok()]);
  assert.deepEqual(routes, ["retry", "accepted"]);
  assert.equal(end, "accepted");
  assert.match(checkpointRoute(refused(words), "red").refusal, /tests\/b\.mjs::older/, "the retry is told which test broke");
});

test("soak: placeholders that put a test in a new file the suite list does not name: the finish's red suite goes to one mend, judged by the full suite", () => {
  const finish = ok({ ok: true, mend: { role: "implement-tests", failing: ["tests/registry.mjs::every_file_listed"] } });
  assert.deepEqual(okDoc(finish).mend.failing, ["tests/registry.mjs::every_file_listed"]);
  assert.deepEqual(playStep("mend", [refused("the tests failed: every_file_listed"), ok()]).routes, ["retry", "accepted"]);
  // A mend whose tries ran out goes back to the finish, which hands the next way its turn: never a stop.
  assert.equal(playStep("mend", [refused("x"), refused("x"), refused("x")]).end, "give-up");
});

test("soak: a rework whose RED for a new test also rewrites the older test the task changes is refused, and its retry lands", () => {
  assert.deepEqual(playStep("red", [refused("test t0's RED changed tests/old.mjs::old, which has a RED of its own"), ok()]).routes, ["retry", "accepted"]);
});

test("soak: a GREEN refused on every try of its first round is left for the build's end, which rebuilds it; never a stop", () => {
  assert.deepEqual(playStep("green", [refused("t0 still fails"), refused("t0 still fails"), refused("t0 still fails")]), { routes: ["retry", "retry", "retry"], end: "skip-test" });
  assert.deepEqual(playStep("red", [refused("x"), refused("x"), refused("x")]).end, "skip-test");
});

test("soak: agents that crash (come back with nothing) on their first try: pb judges the missing return as a refusal, and the next try lands", () => {
  assert.deepEqual(playStep("red", [refused("the return of code-tdd.implement-tests.t0.r1.a1 is missing"), ok()]).routes, ["retry", "accepted"]);
  // A finder or the coverage check, with nothing to commit: a lost agent is tried again.
  assert.equal(returnedRoute(null), "retry");
});

test("soak: a flaky test outside the task: a run that passes the second time is green, the flip listed as flaky", () => {
  const first = { runner: "fake", exitCode: 1, timedOut: false, failures: ["tests/b.mjs::flaky"] };
  const again = { runner: "fake", exitCode: 0, timedOut: false, failures: [] };
  const settled = settleFlaky(first, again);
  assert.equal(settled.exitCode, 0);
  assert.deepEqual(settled.flaky, ["tests/b.mjs::flaky"]);
});

test("soak: a RED whose test file does not load on its first try is refused for the wrong reason, and its mended retry stands", () => {
  // pb's side: tests/js/red-right-reason.test.mjs.
  assert.deepEqual(playStep("red", [refused("test t0 fails for the wrong reason: its file does not load: SyntaxError"), ok()]).routes, ["retry", "accepted"]);
});

test("soak: a runner whose output never names a test: its RED stands on its failing exit, never a stop", () => {
  // pb's side: tests/js/runner-names.test.mjs. Whether the output names the test is only advice.
  assert.equal(namesTest({ failures: [], excerpt: "1 failing" }, { test_function: "t0" }), false);
  assert.equal(playStep("red", [ok({ ok: true, advice: "set the reporter" })]).end, "accepted");
});

test("soak: pb's call of a single test failing while its file runs fine is a refusal the step's next try gets, never a stop of the run", () => {
  assert.deepEqual(playStep("green", [refused("the selected call of t0 failed where its file passes: the file's run counts"), ok()]).routes, ["retry", "accepted"]);
  assert.equal(runStepHalt(refused("the selected call failed")), null);
});

test("soak: a test no code can make pass ends the build at the human's decision, tests-not-built, after the build's end tried it again", () => {
  assert.equal(playStep("green", [refused("t1 fails"), refused("t1 fails"), refused("t1 fails")]).end, "skip-test");
  assert.ok(DECISION_STOPS.includes(TESTS_NOT_BUILT));
  assert.ok(!CANNOT_GO_ON_STOPS.includes(TESTS_NOT_BUILT));
});

test("soak: a safety-net fix whose checkpoint is still running twice is collected on the next call, and the task ends", () => {
  const still = { pb_ran: 1, pb_docs: [null], cli_exit_code: STILL_RUNNING_EXIT, cli_output: "pb: still running: the suite" };
  // The same words waited on twice are one command: the call resumes at that command, never past its end.
  assert.equal(resumeAt(still, 1), 0);
  assert.equal(resumeAt({ ...still, pb_ran: 2, pb_docs: [null, null] }, 1), 0);
  assert.equal(fixCheckpointOutcome(ok({ ok: true, committed: true })), null, "the collected commit goes to the checker");
  assert.ok(isLongVerb("checkpoint", []));
});

test("soak: a RED in a new test file lands with the suite listing in the same step, so nothing is left to commit by hand", () => {
  // pb's side: the step's commit takes every file it lists (tests/js/pb-checkpoint.test.mjs).
  assert.equal(playStep("red", [ok({ ok: true, paths: ["tests/c.mjs", "tests/registry.txt"] })]).end, "accepted");
});

test("soak: a review that leaves a style point, a real problem and a loss-of-work problem unfixed: the stage goes on, the task ends and queues them", () => {
  // A fix loop at its cap leaves its findings; only a failed step or an unread reply ends the stage.
  assert.equal(fixStopReason({ stopReason: "attempt-cap" }), null);
  const style = { severity: "medium", kind: "fix-here", title: "Usage test depends on CLI usage text" };
  const real = { severity: "medium", kind: "risk", title: "The older line is dropped on rerun" };
  const losing = { severity: "medium", kind: "risk", title: "Cleanup deletes an unmerged branch", loses_work: true };
  assert.deepEqual([style, real, losing].map(isDecisionFinding), [false, true, true]);
  assert.deepEqual([style, real, losing].map(losesWorkFinding), [false, false, true]);
  assert.equal(losingDoubts([losing], new Set(), "Task A").autoReworked.length, 1, "the loss-of-work one is reworked by pb at once");
});

test("soak: a new feature whose cycle refactor keeps breaking a test is left as is, and the task ends", () => {
  assert.deepEqual(playRefusals("refactor", [false, false, false]), ["refuse", "refuse", "leave-refused"]);
  // pb's checkpoint then answers the third try as done (left as is), so the stage reads it accepted.
  assert.equal(playStep("refactor", [refused("t0 fails"), refused("t0 fails"), ok({ ok: true, leftAsIs: true })]).end, "accepted");
});

test("soak: a refactoring step that breaks a test on its first try, then lands", () => {
  assert.deepEqual(playStep("refactor-step", [refused("the tests failed, so nothing was committed"), ok()]).routes, ["retry", "accepted"]);
});

test("soak: a refactoring step refused on every try is left as is, and the task ends with the step on the unit's questions", () => {
  assert.deepEqual(playRefusals("refactor-step", [false, false, false]), ["refuse", "refuse", "leave-refused"]);
  assert.equal(playStep("refactor-step", [refused("x"), refused("x"), ok({ ok: true, leftAsIs: true })]).end, "accepted");
});

// ---------- the unit's end ----------

test("soak: the unit end publishes a branch holding a commit made outside any task: the commit is listed, never refused", () => {
  assert.deepEqual(commitsOutsideTasks({ unit: { commits: ["a1", "b2"] }, commits: ["a1", "e80cc74", "b2"] }), ["e80cc74"]);
});

test("soak: the unit end runs a Rework the human answered as its 21st question, then publishes", () => {
  let unit = { questions: Array.from({ length: 20 }, (_, i) => ({ gate: "G:task-end", task: "Task A", step: "review", ambiguity: `settled doubt ${i}`, answer: "keep", answeredAt: "x", settled: "keep" })) };
  unit = addQuestions(unit, { gate: "session", task: "Task A", doubts: [{ step: "the session", ambiguity: "Should the export also write JSON?" }] });
  assert.equal(unit.questions.length, 21, "the 21st question is kept in full");
  unit = answerQuestion(unit, 21, "Rework: write JSON too", "2026-12-12T10:00:00.000Z");
  assert.deepEqual(answeredQuestions(unit).map(({ n }) => n), [21]);
  const task = reworkTask("Export", 1, unit.questions[20]);
  unit = settleQuestion(unit, 21, "rework", task.title);
  assert.equal(unit.questions[20].settled, "rework");
  assert.match(task.text, /write JSON too/);
});

test("soak: a publish refused over the human's own uncommitted file waits on the human, never run again on the same state", async () => {
  const { FINISH_VERBS, refusedAction } = await import("../../shared-node/refused-verb.mjs");
  assert.ok(FINISH_VERBS.includes("publish"));
  const said = refusedAction({ verb: "publish", message: "the tree holds notes.txt, which no task changed" });
  assert.match(said, /Do not run pb publish again as things stand/);
});

test("soak: a full suite whose tests start pb gives its own result: pb's job variables never reach the project's commands", () => {
  const env = projectEnv({ PATH: "/bin", [JOB_ENV]: "/tmp/job.done", PB_JOB_WAIT_MS: "50", HOME: "/h" });
  assert.deepEqual(Object.keys(env).sort(), ["HOME", "PATH"]);
});

test("soak: a base merge whose suite outlives the caller runs as a job, collected by the next call and run once", () => {
  assert.ok(isLongVerb("unit status", []));
  assert.ok(isLongVerb("test", ["--full"]));
  const still = { pb_ran: 1, pb_docs: [null], cli_exit_code: STILL_RUNNING_EXIT, cli_output: "pb: still running: pb unit status" };
  assert.equal(resumeAt(still, 1), 0, "the same command again collects the run");
});

test("soak: a base merge whose suite fails gets a task that makes it pass, then the unit publishes", () => {
  const failing = [{ runner: "fake", exitCode: 1, timedOut: false, failures: ["tests/a.mjs::t0"], excerpt: "t0 failed" }];
  const need = failedSuiteNeedingTask({ tasks: [], rebaseSuite: { head: "h1", passed: false, failing } }, null, "h1");
  assert.deepEqual(need, { head: "h1", failing });
  const task = mendTask("Export", 1, need);
  assert.match(task.title, /^Mend 1 in Export: the full suite fails at HEAD/);
  assert.equal(failedSuiteNeedingTask({ tasks: [], rebaseSuite: { head: "h1", passed: true } }, null, "h1"), null, "a green suite needs none");
});

test("soak: a base merge that conflicts is merged in marked, a task resolves it, then the unit publishes", () => {
  const merge = { sha: "abcdef1234567", target: "origin/main", files: ["same.txt"] };
  assert.equal(mergeNeedingTask([merge], []), merge);
  const task = conflictMendTask("Export", 1, merge);
  assert.equal(mergeNeedingTask([merge], [{ title: task.title, checked: false }]), null);
  assert.equal(mergeNeedingTask([], [{ title: task.title, checked: true }]), null, "resolved: nothing more");
  assert.ok(CONFLICT_TASKS >= 1);
});

// The unit open in the publish run, with Task A's record: its box was ticked by its task's end, not by hand.
const OPEN_EXPORT = { plan: "plan.md", openUnit: { unit: "Export", plan: "plan.md", tasks: [{ title: "Task A" }] }, parked: [] };
const PLAN_HEAD = ["# Plan", "", "## Tasks", "", "### Tracer 1: Export", "", "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", ""];

test("soak: a Rework answered while the publish run is open is run: the answer is settled into a task of the unit, then it publishes", () => {
  let unit = addQuestions({ questions: [] }, { gate: "G:publish", task: "Task A", doubts: [{ step: "publish", ambiguity: "Should the export also write JSON?" }] });
  unit = answerQuestion(unit, 1, "Rework: write JSON too", "t");
  assert.equal(answeredQuestions(unit).length, 1, "an answer stands in the way of publish until it is settled");
  unit = settleQuestion(unit, 1, "rework", reworkTask("Export", 1, unit.questions[0]).title);
  assert.equal(answeredQuestions(unit).length, 0);
});

test("soak: a task added to the unit's plan during the publish run is run next, then the unit publishes", () => {
  const { units } = parsePlan([...PLAN_HEAD, "- [ ] **Task B**", "", "  Add more.", ""].join("\n"));
  const step = planStep(units, OPEN_EXPORT);
  assert.equal(step.next?.title, "Task B");
});

test("soak: a [HUMAN] task added to the unit's plan during the publish run waits on the human", () => {
  const { units } = parsePlan([...PLAN_HEAD, "- [ ] **Task H: [HUMAN] Sign it off**", "", "  Sign.", ""].join("\n"));
  const { stop } = planStep(units, OPEN_EXPORT);
  assert.equal(stop?.reason, "human");
});

// ---------- overnight: parking and stacking ----------

const parked = (over) => ({ id: "001-a", unit: "A", kind: "publish", waiting: true, approved: false, needsWork: false, parent: null, ...over });

test("soak: overnight, three units are built, each parked at G:publish and stacked on the one before, with nothing pushed", () => {
  // Each unit waiting at G:publish is parked when the plan has a next unit, and the next stacks on its local branch.
  assert.deepEqual(parkingStep({ active: { unit: "A", kind: "publish", waiting: true }, entries: [], planNext: { unit: "B", chain: ["A"] } }), { do: "park" });
  const units = [{ unit: "A", pr: null, dependsOn: null }, { unit: "B", pr: null, dependsOn: "A" }, { unit: "C", pr: null, dependsOn: "B" }];
  const onA = stackFor({ units, unit: "B", prs: {}, parked: { A: { branch: "feat/a" } }, stackDepth: 3 });
  assert.deepEqual(onA.stackOn, { unit: "A", branch: "feat/a", local: true, depth: 1 });
  const onB = stackFor({ units, unit: "C", prs: {}, parked: { A: { branch: "feat/a" }, B: { branch: "feat/b" } }, stackDepth: 3 });
  assert.equal(onB.stackOn.branch, "feat/b");
  // With every unit parked and nothing left, the night ends at the human's queue.
  const entries = [parked(), parked({ id: "002-b", unit: "B", parent: "A" }), parked({ id: "003-c", unit: "C", parent: "B" })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: null }), { do: "wait", waiting: ["001-a", "002-b", "003-c"] });
});

test("soak: in the morning the human approves all three, and pb publishes them in order, parents first", () => {
  const approved = (over) => parked({ waiting: false, approved: true, ...over });
  const entries = [approved(), approved({ id: "002-b", unit: "B", parent: "A" }), approved({ id: "003-c", unit: "C", parent: "B" })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: null }), { do: "switch", id: "001-a" });
  assert.deepEqual(parkingStep({ active: null, entries: entries.slice(1).map((e) => (e.unit === "B" ? { ...e, parent: null } : e)), planNext: null }), { do: "switch", id: "002-b" });
});

test("soak: a rework the human asks for on the first parked unit is built, and the other two are restacked on it", () => {
  const entries = [parked({ needsWork: true }), parked({ id: "002-b", unit: "B", parent: "A" })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: null }), { do: "switch", id: "001-a" }, "the rework is taken up first");
  const moved = [parked(), parked({ id: "002-b", unit: "B", parent: "A", needsWork: true })];
  assert.deepEqual(parkingStep({ active: null, entries: moved, planNext: null }), { do: "switch", id: "002-b" }, "a child whose parent moved is restacked");
});

test("soak: a rework on the first parked unit that conflicts with the second is resolved by a task, and the night goes on", () => {
  const merge = { sha: "1234567abcdef", target: "feat/a", files: ["shared.txt"] };
  assert.equal(mergeNeedingTask([merge], []), merge);
  assert.match(conflictMendTask("B", 1, merge).title, /resolve the conflicts the merge of feat\/a/);
});

test("soak: overnight, two units whose reviews leave unfixed findings are parked at G:publish with their questions, and nothing is pushed", () => {
  const losing = { title: "Cleanup deletes an unmerged branch", claim: "x", loses_work: true };
  assert.equal(losingDoubts([losing], new Set(), "Task A").items[0].autoAnswer !== undefined, true);
  assert.deepEqual(parkingStep({ active: { unit: "A", kind: "publish", waiting: true }, entries: [], planNext: { unit: "B", chain: [] } }), { do: "park" });
});

// ---------- the stop family: a step that gets its job done within its tries finishes the stage ----------

// Each way a try stumbles is a refusal of pb's (tested per rule at the CLI: pb-red-green, pb-checkpoint,
// stage-leaves-no-edits, red-on-existing-tests). Whatever the queue of stumbles, a try that does the job is accepted, and
// only the tries running out or a blocker said twice ends the step otherwise.
const GREEN_STUMBLES = {
  failSame: "the tests failed: t0 expected 'worktree' to equal 'root'",
  failDiff: "the tests failed: TypeError: thing 2 is not a function",
  ownFileQuiet: "a GREEN may not change its own test file tests/a.mjs",
  stray: "notes.txt changed and no step lists it",
  empty: "the GREEN changed nothing",
  none: "the return of the GREEN is missing",
  unchangedListed: "src.mjs is listed but did not change",
  breaksEarlier: "the tests the task already closed fail: t0",
};
const RED_STUMBLES = {
  outsideTests: "a RED may change only test files: src.mjs",
  placeholder: "test t0 fails for the wrong reason: it is still the placeholder",
  none: "the return of the RED is missing",
  unchangedListed: "tests/a.mjs is listed but did not change",
  stray: "tests/scratch.mjs changed and no step lists it",
  breaksEarlier: "the tests the task already closed fail: t0",
};

test("stop family: a GREEN or RED that stumbles any way, once or twice, then does its job, finishes its step", () => {
  for (const [step, stumbles] of [["green", GREEN_STUMBLES], ["red", RED_STUMBLES]]) {
    const kinds = Object.keys(stumbles);
    const queues = [...kinds.map((k) => [k]), ...kinds.flatMap((a) => kinds.map((b) => [a, b]))];
    for (const queue of queues) {
      const { end } = playStep(step, [...queue.map((k) => refused(stumbles[k])), ok()]);
      assert.equal(end, "accepted", `${step}: ${queue.join(" → ")}`);
    }
  }
});

test("stop family: three stumbles of a test's step hand it to the build's end, never a stop", () => {
  for (const [step, stumbles] of [["green", GREEN_STUMBLES], ["red", RED_STUMBLES]]) {
    for (const k of Object.keys(stumbles)) assert.equal(playStep(step, [refused(stumbles[k]), refused(stumbles[k]), refused(stumbles[k])]).end, "skip-test", `${step} ${k}`);
  }
});

test("stop family: a GREEN that says its own test file blocks it goes back to RED, which rewrites the test", () => {
  const back = playStep("green", [refused("send the test back to RED: test t0 cannot pass without a change to its own file tests/a.mjs")]);
  assert.equal(back.end, "sent-back");
  assert.match(back.routed.refusal, /tests\/a\.mjs/, "RED gets GREEN's words");
});

test("stop family: a test that passed at RED on an earlier GREEN's code ends covered, its GREEN skipped", () => {
  assert.equal(playStep("green", [refused("test t1 is covered: it passed at RED after an earlier GREEN, so its GREEN is skipped")]).end, "covered");
});

test("stop family: a RED that names the same blocker twice stops at the human's word; once is only a retry", () => {
  assert.deepEqual(playRefusals("red", [true, true]), ["refuse", "stop-blocked"]);
  assert.deepEqual(playRefusals("red", [true, false, true]), ["refuse", "refuse", "refuse"]);
});

test("stop family: a cycle's tidy-up that stumbles (breaks tests, blocked, empty, no return, stray, edits a test file) is never worth a stop", () => {
  assert.deepEqual(playRefusals("refactor", [true, true]), ["refuse", "leave-blocked"]);
  assert.deepEqual(playRefusals("refactor", [false, false, false]), ["refuse", "refuse", "leave-refused"]);
  for (const stumble of ["the tests failed", "a refactor-code fixer may not change tests/a.mjs", "the fix changed nothing", "the return is missing", "notes.txt changed and no step lists it"]) {
    assert.deepEqual(playStep("refactor", [refused(stumble), ok()]).routes, ["retry", "accepted"], stumble);
  }
});

test("stop family: a light review that comes back with nothing, or with no findings array, runs again", () => {
  assert.equal(returnedRoute(null), "retry");
  assert.equal(triesOutRoute("review").reason, STEP_STOPS.stepFailed, "only every try lost is a failed step");
});

test("stop family: a call pb never answered halts the step as relay-unread; a run pb stopped halts with no stop of its own", () => {
  assert.equal(runStepHalt(unanswered), STEP_STOPS.relayUnread);
  assert.equal(runStepHalt(refused("the run stopped: human-stopped")), STEP_STOPS.runStopped);
  assert.equal(unusableReplyStop(unanswered), STEP_STOPS.relayUnread);
});

// ---------- the stop family in the review: a fix loop that stumbles still lets the safety net finish ----------

// One fix group's life in the fix loop: each try's checkpoint outcome, rolled back and routed until kept or left.
function playFixes(outcomes, { maxAttempts = 5, blockers = [] } = {}) {
  let failedAttempts = 0;
  let blockedBefore = false;
  const seen = [];
  for (const [i, outcome] of outcomes.entries()) {
    if (outcome === "kept") return { seen, end: "kept" };
    seen.push(outcome);
    failedAttempts += 1;
    const route = fixRetryRoute({ printed: null, failedAttempts, maxAttempts, oneTry: false, blocker: blockers[i] ?? "", blockedBefore, groupLintMisses: 0, lintGroup: false });
    ({ failedAttempts, blockedBefore } = route);
    if (route.next !== "retry") return { seen, end: route.next };
  }
  return { seen, end: "kept" };
}

test("review family: a fix that breaks the tests, is refused by the hook or for its return, or by pb otherwise, is rolled back and tried again", () => {
  assert.equal(fixCheckpointOutcome(refused("the tests failed, so nothing was committed")).outcome, "red");
  assert.equal(fixCheckpointOutcome(refused("the commit hook refused the fix, so nothing was committed")).outcome, "hook-refused");
  assert.equal(fixCheckpointOutcome(refused("the fix's return was refused, so nothing was committed")).outcome, "return-refused");
  assert.equal(fixCheckpointOutcome(refused("notes.txt changed and the fix does not list it")).outcome, "unjudged");
  assert.equal(fixCheckpointOutcome(unanswered).outcome, "relay-lost");
  assert.deepEqual(playFixes(["red", "kept"]), { seen: ["red"], end: "kept" });
});

test("review family: a fix that changed nothing (empty, or unchanged but listed) is kept unchecked: it answered nothing, and nothing stops", () => {
  assert.deepEqual(fixCheckpointOutcome(ok({ ok: true, committed: false })), { outcome: "kept", checked: false });
});

test("review family: a fix pb refused as new behaviour goes to the build, and a fix that handed behaviour on says how much", () => {
  assert.equal(fixCheckpointOutcome(refused("the fix adds new behaviour with no failing test first: 20 new lines of code in src.mjs")).outcome, "handed-to-build");
  assert.deepEqual(fixCheckpointOutcome(ok({ ok: true, committed: false, handedToBuild: 2 })), { outcome: "kept", checked: false, handedToBuild: 2 });
});

test("review family: a fixer that names its blocker twice leaves the group as is", () => {
  assert.equal(playFixes(["red", "red", "red"], { blockers: ["the test file sets it", "the test file sets it"] }).end, "leave");
});

test("review family: five tries the checker turns down reach the cap: the finding is left as is and the stage finishes", () => {
  assert.deepEqual(playFixes(["rejected", "rejected", "rejected", "rejected", "rejected"]), { seen: ["rejected", "rejected", "rejected", "rejected", "rejected"], end: "leave" });
  assert.equal(fixStopReason({ stopReason: null }), null);
});

test("review family: a rollback with nothing to undo is fine, and one pb refuses leaves the group for the human, never a stop", () => {
  assert.equal(rollbackRoute(refused("k1 was already rolled back, so nothing was touched")).ok, true);
  assert.equal(rollbackRoute(refused("the tree moved")).ok, false);
});

test("review family: a lint text that keeps missing the format ends only the lint loop", () => {
  const route = fixRetryRoute({ printed: null, failedAttempts: 0, maxAttempts: 5, oneTry: false, blocker: "", blockedBefore: false, groupLintMisses: MAX_LINT_MISSES, lintGroup: true });
  assert.equal(route.next, "stop-lint-unfixed");
});

test("review family: a suite already red when the safety net starts sends the run back to the build; red again after the build reran stops as tests-red", () => {
  assert.deepEqual(sendBackRoute(ok({ ok: true, to: "code-tdd" })), { route: "sent-back", to: "code-tdd" });
  // A second red: pb refuses the send-back, and the stage stops for its red suite, a decision for the human.
  assert.deepEqual(sendBackRoute(refused("the build was already sent back once for this red suite")), { route: "stop", reason: STEP_STOPS.testsRed });
  assert.ok(DECISION_STOPS.includes(STEP_STOPS.testsRed));
});

test("review family: a red start whatever the runner relays: pb's own record decides, and the end with no finish goes back to the build", () => {
  // The runner's words never reach the stage: only pb's record does. A red suite at the finish is a send-back.
  assert.deepEqual(unfinishedRoute(refused("the tests failed, so the stage cannot finish")), { route: "suite-red" });
  assert.deepEqual(unfinishedRoute(unanswered), { route: "stop", reason: STEP_STOPS.relayUnread });
});
