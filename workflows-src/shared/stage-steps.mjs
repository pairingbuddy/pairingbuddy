// What every stage does alike. RUNNER_SCHEMA comes from the stage's own pb-inline line, and buildKey, buildLabel,
// shellWord and the spent-line wording from its pb-inline-module lines.

// The output tokens the run had spent when this stage began, so the finish runner can report what the stage itself spent.
const spentAtStart = budget.spent();
// Only the finish runner reports the stage's own spend, never less than zero.
const spentLines = (commands) =>
  commands.some(isFinishWords)
    ? [spentTokensLine(Math.max(0, Math.floor(budget.spent() - spentAtStart)))]
    : [];

const isMissing = (value) => value === undefined || value === null || value === '';

function missingArgument() {
  if (isMissing(args.task)) return { started: false, reason: 'args.task is required' };
  if (isMissing(args.pluginRoot)) return { started: false, reason: 'args.pluginRoot is required' };
  return null;
}

const pinnedKey = (schema, pbKey) => ({
  ...schema,
  properties: { ...schema.properties, pb_key: { ...schema.properties.pb_key, enum: [pbKey] } },
});

// The serialized task cannot end its block or start a line of its own.
const taskBlock = () => ['<task>', JSON.stringify(args.task).replace(/</g, '\\u003c'), '</task>'];

const pbCommand = (words) => `node ${shellWord(`${args.pluginRoot}/cli/pb.mjs`)} ${words}`;

// pb answers every command of a call under its key (pb_ran). A call pb did not answer to the end is run again from the first
// command it did not answer: one cut off with no answer (a Bash call stopped at its cap, or a runner that ran nothing), and
// one pb's long job outlived ("pb: still running", exit 75), whose same words attach to the job or collect its result. A
// command pb refused ends the call, as the runner stops there.
const STILL_RUNNING_EXIT = 75;
const STILL_RUNNING_LINE = /^pb: still running: /m;
// How often one runner call is run again: with pb's 9-minute wait, well over an hour of one suite.
const MAX_CUT_OFFS = 8;

// The index of the command to run again, or -1 when pb answered the call to its end or refused it. A still-running answer
// that counts more commands than the call held resumes at its last command, never past its end: an empty call runs
// nothing and reads as a step with nothing usable (live T8a, 2026-12-12).
function resumeAt(relay, count) {
  const ran = pbRan(relay);
  if (ran > 0 && relay.cli_exit_code === STILL_RUNNING_EXIT && STILL_RUNNING_LINE.test(relay.cli_output ?? '')) return Math.min(ran, count) - 1;
  if (ran < count && (ran === 0 || relay.cli_exit_code === 0)) return ran;
  return -1;
}

const cutOffItem = (item, n) => `${item ?? 'run'}-again${n}`;

// The CLI commits and proves the evidence, so the runner only runs the words it is given, each with this call's key, under
// which pb keeps what it printed. A stage that runs it more than once gives each run its own round, since a key is one
// return. spawn counts it, for a stage that keeps a count. A call pb did not answer to the end is run again from the first
// command it did not answer, under its own key, and the stage sees only the last return.
async function runCommands(stage, commands, { tddPhase = null, item = null, round = 1, spawn = pbAgent } = {}) {
  let run = await runOnce(stage, commands, { tddPhase, item, round, spawn });
  let left = commands;
  for (let n = 1, at = resumeAt(run.result, left.length); n <= MAX_CUT_OFFS && at !== -1; n += 1, at = resumeAt(run.result, left.length)) {
    left = left.slice(at);
    run = await runOnce(stage, left, { tddPhase, item: cutOffItem(item, n), round, spawn });
  }
  return run;
}

async function runOnce(stage, commands, { tddPhase, item, round, spawn }) {
  phase('runner');
  const role = 'runner';
  const pbKey = buildKey({ stage, role, item, round, attempt: args.attempt });
  const label = buildLabel({ stage, phase: tddPhase, role, item, round });
  const prompt = [
    'Run the commands below, in order, exactly as written.',
    returnKeyLine(pbKey),
    ...spentLines(commands),
    '',
    '<commands>',
    ...commands.map((words) => pbCommand(`${words} --call ${pbKey}`)),
    '</commands>',
  ].join('\n');
  const result = await spawn(prompt, { agentType: 'pairingbuddy:runner', label, schema: pinnedKey(RUNNER_SCHEMA, pbKey) });
  return { pbKey, label, result };
}

// What a stage that reviewed its work tells the session first: review, how each finding ended (lensAttack's review), then
// result, what the stage ends with: the artifact the last kept fix wrote, else the stage's own first return. The round's
// pre-fix lists stay behind these, under lensAttack.
const endState = (lensResult, result) => ({ review: lensResult.review, result: lensResult.final ?? result });

// The early return for a lens round that stopped the stage, or null to carry on. Only a step-failed or relay-unread stop ends it here:
// a fix loop that reached its cap leaves its findings as is and the stage goes on.
async function fixStop(stage, lensResult, round) {
  const reason = lensResult.stopReason;
  if (reason !== 'step-failed' && reason !== 'relay-unread') return null;
  const early = { started: true, stopReason: reason, review: lensResult.review, lensAttack: lensResult };
  const runner = await runCommands(stage, [`stage stop ${reason}`], { round });
  return { ...early, runner };
}

// ---------- how every stage ends ----------
// A stage's workflow never returns with its stage still active: pb then shows "its workflow ended without finishing", and
// a restart takes the same path (live safety net, 2026-12-04: the docs commit was refused for a red suite, the runner
// stopped there, and the stage returned as if it had finished). Its last step ends in pb's finish of this stage, a stop pb
// recorded, or a send-back.
// A commit or a finish pb refused for a failing full suite.
const END_TESTS_FAILED = /^pb: the tests failed, so (?:nothing was committed|the stage cannot finish)/m;
const END_RUN_STOPPED = /^pb: the run (?:has )?stopped/m;

// Whether pb's record of a call holds its finish of this stage.
function finishedIn(relay, stage) {
  if (relay?.cli_exit_code !== 0) return false;
  const doc = pbDoc(relay);
  return doc?.ok === true && doc.finished === true && doc.stage === stage;
}


// A red suite at the stage's end: the run goes back to the stage before it when pb finds that stage left it red (the
// build), else the stage stops as tests-red, since no fix of this stage may land on a red suite.
async function suiteRedEnd(stage, { round, spawn }) {
  const back = await runCommands(stage, ['stage back'], { round, item: 'end-back', spawn });
  const printed = back.result?.cli_exit_code === 0 ? pbDoc(back.result) : null;
  if (printed?.ok === true && printed.stop === undefined && typeof printed.to === 'string') return { runner: back, stopReason: null, sentBack: printed.to };
  if (printed?.ok === true && printed.stop !== undefined) return { runner: back, stopReason: 'step-failed' };
  // pb refused the send-back: tests-red. A reply it could not read says nothing of the suite.
  const reason = unusableReplyStop(back.result) === 'relay-unread' ? 'relay-unread' : 'tests-red';
  const stop = await runCommands(stage, [`stage stop ${reason}`], { round, item: 'end-stop', spawn });
  return { runner: stop, stopReason: reason };
}

// What a stage's last runner call ended in, settled so pb has it: { runner, stopReason, sentBack? }. stopReason is null
// for a finished stage or a send-back, 'run-stopped' when pb already holds the stop, else the stop this records. An answer
// with no finish in it (pb ran the commands before the finish, and not the finish) asks pb to finish once more: a stage
// that finished says so again, and one that did not finishes now.
async function settleEnd(stage, runner, { round = 1, spawn = pbAgent } = {}) {
  if (finishedIn(runner.result, stage)) return { runner, stopReason: null };
  let last = runner;
  if (!pbRefused(last.result)) {
    last = await runCommands(stage, ['stage finish'], { round, item: 'finish-again', spawn });
    if (finishedIn(last.result, stage)) return { runner: last, stopReason: null };
  }
  const output = last.result?.cli_output ?? '';
  if (pbRefused(last.result) && END_RUN_STOPPED.test(output)) return { runner: last, stopReason: 'run-stopped' };
  if (pbRefused(last.result) && END_TESTS_FAILED.test(output)) return suiteRedEnd(stage, { round, spawn });
  // A finish pb refused is a step that failed; one pb never answered, twice, is a reply the stage could not read.
  const reason = unusableReplyStop(last.result);
  const stop = await runCommands(stage, [`stage stop ${reason}`], { round, item: 'end-stop', spawn });
  return { runner: stop, stopReason: reason };
}

// Runs a stage's last step (its commands end in stage finish) and settles how it ended.
async function endStage(stage, commands, { round = 1, spawn = pbAgent } = {}) {
  return settleEnd(stage, await runCommands(stage, commands, { round, spawn }), { round, spawn });
}

// The fields a stage's return takes from how it ended: its last runner, the stop (when there is one) and the send-back.
const endOutcome = (end) => ({ runner: end.runner, ...(end.stopReason === null ? {} : { stopReason: end.stopReason }), ...(end.sentBack === undefined ? {} : { sentBack: end.sentBack }) });
