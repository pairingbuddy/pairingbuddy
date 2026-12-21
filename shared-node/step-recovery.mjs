// One step's failure inside a stage, read and routed in one place. A stage script has no shell: every pb command reaches
// it as pb's own record of a runner call (the runner-return hook puts it in the runner's return, shared-node/call-results.mjs):
// pb_ran, how many of the call's commands pb answered, pb_docs, the document each one printed (null for a refusal), and
// the last command's cli_exit_code and cli_output. This module is the only reader of that record and the only place that
// turns it into the stage's next move: go on, try again with pb's words, hand a test on, settle the finish, or a stop code.
// Stages and the shared stage code compose it (every stage inlines it); tests/js/step-recovery-structure.test.mjs fails
// when one reads pb's answer or names a stop on its own. Run-level failures are shared-node/auto-route.mjs's.
// No imports, no Node APIs: build-workflows inlines it by stripping `export `.

// The stop codes a stage writes (shared-node/stop-codes.mjs STAGE_STOP_REASONS), plus run-stopped: pb already stopped the
// run, so the stage records nothing, and lint-unfixed, the lint loop's own end.
export const STEP_STOPS = {
  stepFailed: 'step-failed',
  relayUnread: 'relay-unread',
  testsRed: 'tests-red',
  agentBudget: 'agent-budget',
  runStopped: 'run-stopped',
  lintUnfixed: 'lint-unfixed',
};

// ---------- pb's record of a call ----------

// How many commands of the call pb answered: 0 when the return carries no record of pb's.
export const pbRan = (relay) => (Number.isInteger(relay?.pb_ran) && relay.pb_ran > 0 && Array.isArray(relay.pb_docs) ? relay.pb_ran : 0);

export const pbAnswered = (relay) => pbRan(relay) > 0;

// The document the last command pb answered printed, or null: a refusal, or no answer.
export const pbDoc = (relay) => (pbAnswered(relay) ? relay.pb_docs[pbRan(relay) - 1] ?? null : null);

// Every document the call printed, in order.
export const pbDocs = (relay) => (pbAnswered(relay) ? relay.pb_docs.slice(0, pbRan(relay)).filter((doc) => doc !== null && typeof doc === 'object') : []);

// pb refused the call's last command it answered: it exited non-zero, and its words (cli_output) say why.
export const pbRefused = (relay) => pbAnswered(relay) && relay.cli_exit_code !== 0;

// The call's last command exited zero.
export const pbOk = (relay) => relay?.cli_exit_code === 0;

// What pb printed, read only from an answer it did not refuse.
export const okDoc = (relay) => (pbOk(relay) ? pbDoc(relay) : null);
export const okDocs = (relay) => (pbOk(relay) ? pbDocs(relay) : []);

// The stop for a step whose answer is not one it can go on with: pb's own refusal is a step that failed; no answer from
// pb at all, after the reruns runCommands makes, is relay-unread.
export const unusableReplyStop = (relay) => (pbRefused(relay) ? STEP_STOPS.stepFailed : STEP_STOPS.relayUnread);

// The verdict of a 'pr lint' run as { ok, failures }, or null when pb printed none. pb prints the lint's JSON only when
// the lint ran, so a failing verdict stands with the exit it came with.
export function lintReportOf(relay) {
  const report = pbDoc(relay);
  if (typeof report?.ok !== 'boolean') return null;
  if (report.ok) return relay.cli_exit_code === 0 ? { ok: true, failures: [] } : null;
  return Array.isArray(report.failures) ? { ok: false, failures: report.failures } : null;
}

// The refusal a retry is shown: pb's own words. pb also keeps its last refusal, which a retry is pointed at when the
// refusal printed nothing.
export const LAST_REFUSAL_PATH = '.pairingbuddy/run/task/last-refusal.json';
export function refusalText(output) {
  const text = output ?? '';
  return text.trim() === '' ? `pb printed no words for this refusal. pb kept it: read ${LAST_REFUSAL_PATH}, whose text and summary say what to fix.` : text;
}
export const refusalOf = (relay) => refusalText(relay?.cli_output);

// pb's words without its "pb: " lead, for a note.
export const refusalWords = (relay) => (relay?.cli_output ?? '').trim().replace(/^pb: /, '');

// Only the CLI's own first words count: a refusal also quotes the test's output, which can say anything.
const RUN_STOPPED = /^pb: the run (?:has )?stopped/m;
const refusedWith = (relay, words) => pbRefused(relay) && words.test(relay.cli_output ?? '');

// ---------- a call cut off ----------

// pb answers every command of a call under its key. A call pb did not answer to the end is run again from the first
// command it did not answer: one cut off with no answer (a Bash call stopped at its cap, or a runner that ran nothing), and
// one pb's long job outlived ("pb: still running", exit 75), whose same words attach to the job or collect its result. A
// command pb refused ends the call, as the runner stops there.
export const STILL_RUNNING_EXIT = 75;
const STILL_RUNNING_LINE = /^pb: still running: /m;
// How often one runner call is run again: with pb's 9-minute wait, well over an hour of one suite.
export const MAX_CUT_OFFS = 8;

// The index of the command to run again, or -1 when pb answered the call to its end or refused it. A still-running answer
// that counts more commands than the call held resumes at its last command, never past its end: an empty call runs
// nothing and reads as a step with nothing usable (live T8a, 2026-12-12).
export function resumeAt(relay, count) {
  const ran = pbRan(relay);
  if (ran > 0 && relay.cli_exit_code === STILL_RUNNING_EXIT && STILL_RUNNING_LINE.test(relay.cli_output ?? '')) return Math.min(ran, count) - 1;
  if (ran < count && (ran === 0 || relay.cli_exit_code === 0)) return ran;
  return -1;
}

// A call run again from a command pb did not answer is still one call to the stage: the commands pb answered before the
// cut stand (standing: how many), then the last run's record of the rest. earlier: the record so far.
export function resumedRecord(earlier, standing, last) {
  const kept = pbAnswered(earlier) ? earlier.pb_docs.slice(0, Math.min(standing, pbRan(earlier))) : [];
  if (kept.length === 0) return last;
  const docs = pbAnswered(last) ? last.pb_docs.slice(0, pbRan(last)) : [];
  return { ...last, pb_ran: kept.length + docs.length, pb_docs: [...kept, ...docs] };
}

// A call of a step's command and the commands that ride with it (a cycle's snapshot after its GREEN checkpoint), read
// apart: first is the record of the step's command alone, rest the record of the others, or null when pb never got to
// them. pb answered a later command only when the first exited 0, since the runner stops at the first refusal.
export function firstAndRest(relay) {
  const ran = pbRan(relay);
  if (ran <= 1) return { first: relay, rest: null };
  return { first: { ...relay, cli_exit_code: 0, pb_ran: 1, pb_docs: relay.pb_docs.slice(0, 1) }, rest: { ...relay, pb_ran: ran - 1, pb_docs: relay.pb_docs.slice(1, ran) } };
}

// ---------- one step ----------

// A step's call that ends the stage at once: pb already stopped the run (or set it waiting on the human), so no retry
// helps and the ledger has it; or pb never answered, after runCommands ran it again. null to go on.
export function runStepHalt(relay) {
  if (refusedWith(relay, RUN_STOPPED)) return STEP_STOPS.runStopped;
  if (!pbAnswered(relay)) return STEP_STOPS.relayUnread;
  return null;
}

// A GREEN that failed the same way twice: pb opened the test's RED again, so the test writer gets the evidence.
const SENT_BACK_TO_RED = /^pb: send the test back to RED/m;
// pb's word that a GREEN has nothing left to do: the test passed at RED on code an earlier GREEN wrote.
const ALREADY_COVERED = /^pb: test \S+ is covered: /m;

// What pb's checkpoint of one try says: { route: 'accepted' }, { route: 'halt', reason }, { route: 'sent-back', refusal }
// and { route: 'covered' } (a GREEN only), or { route: 'retry', refusal }, a new agent at the next round with pb's words.
export function checkpointRoute(relay, step) {
  if (pbOk(relay) && pbAnswered(relay)) return { route: 'accepted' };
  const halt = runStepHalt(relay);
  if (halt !== null) return { route: 'halt', reason: halt };
  const refusal = refusalOf(relay);
  if (step === 'green' && SENT_BACK_TO_RED.test(relay.cli_output ?? '')) return { route: 'sent-back', refusal };
  if (step === 'green' && ALREADY_COVERED.test(relay.cli_output ?? '')) return { route: 'covered' };
  return { route: 'retry', refusal };
}

// pb's word on a refused try that made progress (limits.mjs stallAfter): it left fewer failing tests than any try of the
// step before it, so the step's tries start over, in pb's count and in the stage's loop alike.
const PROGRESSED = /^pb: progress: /m;
export const progressLine = (state) => (state?.progressed === true ? `\npb: progress: this try left ${state.best} failing, fewer than any try before, so the step's tries start over` : '');
export const triesAfter = (tries, refusal) => (PROGRESSED.test(refusal ?? '') ? 0 : tries + 1);

// A step whose tries all ran out. A test's RED or GREEN never stops the stage: pb puts its tries away and leaves the test
// for the build's end (pb tdd skip), which builds it once more and asks the human only then. A mend goes back to the
// build's finish, which hands the next way its turn. Any other step stops the stage as step-failed.
export function triesOutRoute(step) {
  if (step === 'red' || step === 'green') return { route: 'skip-test' };
  if (step === 'mend') return { route: 'give-up' };
  return { route: 'halt', reason: STEP_STOPS.stepFailed };
}

// One agent whose return is all there is to its step (a finder, the coverage check): a return with nothing in it is a lost
// agent, tried again.
export const returnedRoute = (result) => (result === null || result === undefined ? 'retry' : 'accepted');

// The finish's own refusal: the change is in, so a new agent would not help.
const FINISH_REFUSED = /^pb: (?:stage \S+ cannot finish|no stage is active)/m;

// A config change's checkpoint and finish: in, or pb stopped the run, or pb never answered, or the finish was refused, is
// settled as the stage's end; any other refusal is the agent's own miss, tried again with pb's words.
export function configRoute(relay) {
  if (!pbRefused(relay) || refusedWith(relay, RUN_STOPPED) || refusedWith(relay, FINISH_REFUSED)) return 'settle';
  return 'retry';
}

// ---------- the stage's end ----------

// Whether pb's record of a call holds its finish of this stage.
export function finishedIn(relay, stage) {
  if (relay?.cli_exit_code !== 0) return false;
  const doc = pbDoc(relay);
  return doc?.ok === true && doc.finished === true && doc.stage === stage;
}

// A commit or a finish pb refused for a failing full suite.
const END_TESTS_FAILED = /^pb: the tests failed, so (?:nothing was committed|the stage cannot finish)/m;

// A stage's last call with no finish in it, after pb was asked to finish once more: pb holds the run's stop already
// (run-held), the suite is red (suite-red: the stage sends the run back), or a stop of pb's refusal or silence.
export function unfinishedRoute(relay) {
  if (refusedWith(relay, RUN_STOPPED)) return { route: 'run-held' };
  if (refusedWith(relay, END_TESTS_FAILED)) return { route: 'suite-red' };
  return { route: 'stop', reason: unusableReplyStop(relay) };
}

// A red suite's send-back (pb stage back): the stage the run goes back to, a stop pb already recorded (held), or the
// stage's own stop: tests-red when pb refused the send-back, relay-unread when its reply said nothing of the suite. A check
// red at the start that pb's own commit caused is mended before any of that (shared-node/check-red.mjs): reverted (the
// stage runs its suite again), or handed to a fixer first with the check's error (fix-first: checks, why, output).
export function sendBackRoute(relay) {
  const printed = okDoc(relay);
  if (printed?.ok === true && printed.stop === undefined && printed.route === 'reverted') return { route: 'reverted' };
  if (printed?.ok === true && printed.stop === undefined && printed.route === 'fix-first' && Array.isArray(printed.checks) && printed.checks.length > 0) {
    return { route: 'fix-first', checks: printed.checks, why: String(printed.why ?? ''), output: String(printed.output ?? '') };
  }
  if (printed?.ok === true && printed.stop === undefined && typeof printed.to === 'string') return { route: 'sent-back', to: printed.to };
  if (printed?.ok === true && printed.stop !== undefined) return { route: 'held', reason: STEP_STOPS.stepFailed };
  return { route: 'stop', reason: unusableReplyStop(relay) === STEP_STOPS.relayUnread ? STEP_STOPS.relayUnread : STEP_STOPS.testsRed };
}

// ---------- the review's fixes ----------

// A lens round ends the stage only on a failed step or an unread reply: a fix loop that reached its cap leaves its
// findings as is, and the stage goes on.
export function fixStopReason(lensResult) {
  const reason = lensResult?.stopReason;
  return reason === STEP_STOPS.stepFailed || reason === STEP_STOPS.relayUnread ? reason : null;
}

const TESTS_FAILED = /^pb: the tests failed, so nothing was committed/m;
// The repo's commit hook (a lint or format check) refused the fix: the fixer's mistake, rolled back like red tests.
const HOOK_REFUSED = /^pb: the commit hook refused the fix, so nothing was committed/m;
// pb refused what the fixer returned (an empty commit subject, say): the fixer's mistake too, rolled back and retried.
const RETURN_REFUSED = /^pb: the fix's return was refused, so nothing was committed/m;
// pb refused the fix as new behaviour with no failing test first (edge-behaviour.mjs) and kept it as an edge gap: the build
// writes it as a new test case, so no retry of the fix may write it.
const NEW_BEHAVIOUR_REFUSED = /^pb: the fix adds new behaviour with no failing test first/m;

// A code fix's checkpoint: relay-lost (pb never answered, so pb sets the fix aside from its own ledger), red, hook-refused,
// return-refused, handed-to-build (new behaviour, which the build writes as a new test case), unjudged (any other refusal,
// with why), kept unchecked (pb committed nothing: a no-change fix that says why, with handedToBuild when its return named
// behaviour for the build), or null when pb committed it and the course checker judges it.
export function fixCheckpointOutcome(relay) {
  if (!pbAnswered(relay)) return { outcome: 'relay-lost' };
  if (relay.cli_exit_code !== 0 && TESTS_FAILED.test(relay.cli_output ?? '')) return { outcome: 'red' };
  if (relay.cli_exit_code !== 0 && HOOK_REFUSED.test(relay.cli_output ?? '')) return { outcome: 'hook-refused' };
  if (relay.cli_exit_code !== 0 && RETURN_REFUSED.test(relay.cli_output ?? '')) return { outcome: 'return-refused' };
  if (relay.cli_exit_code !== 0 && NEW_BEHAVIOUR_REFUSED.test(relay.cli_output ?? '')) return { outcome: 'handed-to-build' };
  if (relay.cli_exit_code !== 0) return { outcome: 'unjudged', why: `pb refused the fix's checkpoint: ${refusalWords(relay)}` };
  const handed = handedToBuildOf(relay);
  if (pbDoc(relay)?.committed === false) return { outcome: 'kept', checked: false, ...(handed > 0 ? { handedToBuild: handed } : {}) };
  return null;
}

// How many behaviours pb handed to the build for a fix it committed: each the fix named in new_behaviour.
export function handedToBuildOf(relay) {
  const handed = pbDoc(relay)?.handedToBuild;
  return Number.isInteger(handed) && handed > 0 ? handed : 0;
}

// pb's word that a rollback has nothing to undo: the tree is already where the rollback would leave it.
const NOTHING_TO_ROLL_BACK = /^pb: (?:none of the paths \S+ lists has changed, so there is nothing to roll back|\S+ was already rolled back, so nothing was touched)/m;

// { ok: false, why } when pb refused the rollback (one that only says there is nothing to undo is ok, with nothing
// printed), else { ok: true, printed } with the document pb printed.
export function rollbackRoute(relay) {
  if (relay?.cli_exit_code !== 0) return NOTHING_TO_ROLL_BACK.test(relay?.cli_output ?? '') ? { ok: true, printed: null } : { ok: false, why: refusalWords(relay) || 'pb never answered' };
  return { ok: true, printed: pbDoc(relay) };
}

// How often a text may miss the lint's format in one group before the loop gives up on it.
export const MAX_LINT_MISSES = 3;

// After a fix was rolled back and counted: { next, failedAttempts, capped, blockedBefore }. next is 'retry', 'leave' (the
// group's findings stay as they are, for the human at G:task-end) or 'stop-lint-unfixed' (the lint group's text keeps
// missing the format). pb's count covers the stage attempt and can be ahead of the loop's, so the larger wins; the cap
// ends the group's retries, never the run. A fixer that twice names what blocks it cannot fix the group.
export function fixRetryRoute({ printed, failedAttempts, maxAttempts, oneTry, blocker, blockedBefore, groupLintMisses, lintGroup }) {
  const counted = Number.isInteger(printed?.failedAttempts) ? Math.max(failedAttempts, printed.failedAttempts) : failedAttempts;
  const capped = printed?.capped === true || printed?.stopped === true || counted >= maxAttempts;
  const at = { failedAttempts: counted, capped };
  if (capped || oneTry) return { next: 'leave', ...at, blockedBefore };
  if (blocker !== '' && blockedBefore) return { next: 'leave', ...at, blockedBefore };
  const blockedNow = blocker !== '';
  if (groupLintMisses >= MAX_LINT_MISSES) return { next: lintGroup ? 'stop-lint-unfixed' : 'leave', ...at, blockedBefore: blockedNow };
  return { next: 'retry', ...at, blockedBefore: blockedNow };
}

// ---------- pb's own side of a refused try ----------

// A tidy refused on every try the stage gives it is left as is and the run goes on: a cycle's refactor, and a refactoring
// task's step, whose undone steps the task's end then asks the human about (G:task-end).
const LEFT_AS_IS_STEPS = ['refactor', 'refactor-step'];

// What pb checkpoint does once it has noted a refused try: 'refuse' (the stage's next try gets pb's words),
// 'leave-blocked' (a cycle's refactor whose fixer twice named what blocks it: undone, left as is), 'leave-refused' (a
// tidy refused on every try: left as is), or 'stop-blocked' (any other step that twice named its blocker: no third try
// clears what only another step or the human can). `blocked` is whether two tries in a row named a blocker, `refused` the
// count of refused tries of this step in the stage attempt.
export function refusalRoute({ step, blocked, refused, maxTries }) {
  if (blocked && step === 'refactor') return 'leave-blocked';
  if (LEFT_AS_IS_STEPS.includes(step) && refused >= maxTries) return 'leave-refused';
  if (blocked) return 'stop-blocked';
  return 'refuse';
}
