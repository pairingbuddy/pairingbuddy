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

// A runner's Bash call cut off while pb was still at work: pb's own "still running" (its job outlived the wait bound), or
// a call stopped by a signal (143 at the Bash cap, 144 with no output) before pb printed a refusal. Neither is the command
// failing: pb runs a long verb as a job, so the same words again attach to it or collect its result.
const STILL_RUNNING_EXIT = 75;
const STILL_RUNNING_LINE = /^pb: still running: /m;
const PB_REFUSAL_LINE = /^pb: /m;
// How often one runner call is run again after a cut-off: with pb's 9-minute wait, well over an hour of one suite.
const MAX_CUT_OFFS = 8;

function isCutOff(relay) {
  const code = relay?.cli_exit_code;
  const output = relay?.cli_output ?? '';
  if (code === STILL_RUNNING_EXIT) return STILL_RUNNING_LINE.test(output);
  return Number.isInteger(code) && code >= 128 && !PB_REFUSAL_LINE.test(output);
}

// The command that was cut off: the runner stops at the first command that exits non-zero, and each command before it
// printed one JSON line, so the cut-off one is the next. A relay with no line to count starts again from the first. A line
// the runner changed still shows its command ran, so it counts.
function cutOffIndex(relay, count) {
  const printed = parsedJsons(relay.cli_output).filter((doc) => doc?.ok === true).length;
  return Math.min(printed, count - 1);
}

const cutOffItem = (item, n) => `${item ?? 'run'}-again${n}`;

// The CLI commits and proves the evidence, so the runner only runs the words it is given. A stage that runs it more than
// once gives each run its own round, since a key is one return. spawn counts it, for a stage that keeps a count. A call
// cut off mid-command is run again from that command, under its own key, and the stage sees only the last relay.
async function runCommands(stage, commands, { tddPhase = null, item = null, round = 1, spawn = pbAgent } = {}) {
  let run = await runOnce(stage, commands, { tddPhase, item, round, spawn });
  let left = commands;
  for (let n = 1; n <= MAX_CUT_OFFS && isCutOff(run.result); n += 1) {
    left = left.slice(cutOffIndex(run.result, left.length));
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
    ...commands.map(pbCommand),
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

// Whether a relay holds pb's finish of this stage.
function finishedIn(relay, stage) {
  if (relay?.cli_exit_code !== 0) return false;
  const doc = relayedJson(relay.cli_output ?? '');
  return doc?.ok === true && doc.finished === true && doc.stage === stage;
}

const isRefusalRelay = (relay) => Number.isInteger(relay?.cli_exit_code) && relay.cli_exit_code !== 0 && /^pb: /m.test(relay.cli_output ?? '');

// A red suite at the stage's end: the run goes back to the stage before it when pb finds that stage left it red (the
// build), else the stage stops as tests-red, since no fix of this stage may land on a red suite.
async function suiteRedEnd(stage, { round, spawn }) {
  const back = await runCommands(stage, ['stage back'], { round, item: 'end-back', spawn });
  const printed = back.result?.cli_exit_code === 0 ? relayedJson(back.result.cli_output ?? '') : null;
  if (printed?.ok === true && printed.stop === undefined && typeof printed.to === 'string') return { runner: back, stopReason: null, sentBack: printed.to };
  if (printed?.ok === true && printed.stop !== undefined) return { runner: back, stopReason: 'step-failed' };
  // pb refused the send-back: tests-red. A reply it could not read says nothing of the suite.
  const reason = unusableReplyStop(back.result) === 'relay-unread' ? 'relay-unread' : 'tests-red';
  const stop = await runCommands(stage, [`stage stop ${reason}`], { round, item: 'end-stop', spawn });
  return { runner: stop, stopReason: reason };
}

// What a stage's last runner call ended in, settled so pb has it: { runner, stopReason, sentBack? }. stopReason is null
// for a finished stage or a send-back, 'run-stopped' when pb already holds the stop, else the stop this records. A relay
// with no finish in it (exit 0, the runner lost or changed pb's words) asks pb to finish once more: a stage that finished
// says so again, and one that did not finishes now.
async function settleEnd(stage, runner, { round = 1, spawn = pbAgent } = {}) {
  if (finishedIn(runner.result, stage)) return { runner, stopReason: null };
  let last = runner;
  if (!isRefusalRelay(last.result)) {
    last = await runCommands(stage, ['stage finish'], { round, item: 'finish-again', spawn });
    if (finishedIn(last.result, stage)) return { runner: last, stopReason: null };
  }
  const output = last.result?.cli_output ?? '';
  if (isRefusalRelay(last.result) && END_RUN_STOPPED.test(output)) return { runner: last, stopReason: 'run-stopped' };
  if (isRefusalRelay(last.result) && END_TESTS_FAILED.test(output)) return suiteRedEnd(stage, { round, spawn });
  // A finish pb refused is a step that failed; one whose reply never came through, twice, is a reply it could not read.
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
