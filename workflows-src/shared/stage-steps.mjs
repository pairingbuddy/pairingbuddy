// What every stage does alike. RUNNER_SCHEMA comes from the stage's own pb-inline line, and buildKey, buildLabel,
// shellWord and the spent-line wording from its pb-inline-module lines.

// The output tokens the run had spent when this stage began, so the finish runner can report what the stage itself spent.
const spentAtStart = budget.spent();
// Only the finish runner reports the stage's own spend, never less than zero.
const spentLines = (commands) =>
  commands.some(isFinishWords)
    ? [spentTokensLine(Math.max(0, Math.floor(budget.spent() - spentAtStart)))]
    : [];

// The args this stage runs on: the attempt the ledger marked, the ledger's task and this plugin's root, read from pb at the
// stage's start (pbStart), never from the session's relay. The gate's updatedInput is proven on StructuredOutput only, so
// the runner-return hook answers this first call from pb's own records (shared-node/stage-args.mjs): the runner runs no
// command, and a relay that drifted, or none, reaches nothing the stage does.
let pbArgs = {};
// The stage's opening commands, which pb ran on the same call, after the args (call-results.mjs OPENING): the record a
// stage hands its first runCommands as ranByHook, so they spawn no runner of their own. null when pb ran none.
let pbOpening = null;

// Reads pb's args, or returns the reason the stage could not start.
async function pbStart(stage) {
  const pbKey = buildKey({ stage, role: 'runner', item: STAGE_ARGS_ITEM, round: 1, attempt: 1 });
  const prompt = ['Run the commands below, in order, exactly as written.', returnKeyLine(pbKey), '', '<commands>', '</commands>'].join('\n');
  const label = buildLabel({ stage, phase: null, role: 'runner', item: STAGE_ARGS_ITEM, round: 1 });
  const relay = await pbAgent(prompt, { agentType: 'pairingbuddy:runner', label, schema: RUNNER_SCHEMA });
  const first = pbAnswered(relay) ? relay.pb_docs[0] : null;
  const handed = first?.args;
  if (handed === null || handed === undefined || typeof handed !== 'object') return { started: false, reason: 'pb handed no args for this stage: run pb status --action' };
  pbArgs = handed;
  pbOpening = Array.isArray(first.opening) ? rideSlice({ ...relay, commands: ['stage args', ...first.opening] }, 1) : null;
  return null;
}

// The part of a hook's record (a return's pb_call) for its commands from `from` up to `to`, as a record of those commands
// alone, to hand one step as its ranByHook; null when pb answered none of them. pb stops at the first command that does
// not exit 0, so a part that ends before the last command pb answered exited 0.
function rideSlice(record, from, to = Infinity) {
  const ran = Math.min(pbRan(record), to) - from;
  if (!Array.isArray(record?.commands) || ran <= 0) return null;
  const cut = from + ran < pbRan(record);
  return { ...record, commands: record.commands.slice(from, to), pb_ran: ran, pb_docs: record.pb_docs.slice(from, from + ran), ...(cut ? { cli_exit_code: 0 } : {}) };
}

// The serialized task cannot end its block or start a line of its own.
const taskBlock = () => ['<task>', JSON.stringify(pbArgs.task).replace(/</g, '\\u003c'), '</task>'];

const pbCommand = (words) => `node ${shellWord(`${pbArgs.pluginRoot}/cli/pb.mjs`)} ${words}`;

// A call pb did not answer to the end is run again from the first command it did not answer (step-recovery's resumeAt).
const cutOffItem = (item, n) => `${item ?? 'run'}-again${n}`;

// The CLI commits and proves the evidence, so the runner only runs the words it is given, each with this call's key, under
// which pb keeps what it printed. A stage that runs it more than once gives each run its own round, since a key is one
// return. spawn counts it, for a stage that keeps a count. A call pb did not answer to the end is run again from the first
// command it did not answer, under its own key. result is the last return; whole is pb's record of every command of the
// call, the ones answered before a cut included.
// ranByHook: the record pb's hook kept as the step's agent returned (its pb_call, hooks/runner-return.mjs). When it ran
// these very commands no runner is spawned for what pb answered there: only what it left runs, as after a cut.
async function runCommands(stage, commands, { tddPhase = null, item = null, round = 1, spawn = pbAgent, ranByHook = null } = {}) {
  const hooked = ranByHook?.commands?.[0] === commands[0] && pbAnswered(ranByHook);
  let run = hooked ? { result: ranByHook } : await runOnce(stage, commands, { tddPhase, item, round, spawn });
  let whole = run.result;
  let left = commands;
  // Run again while the reruns make progress (limits.mjs): fewer commands left, or pb's long job still running, which has
  // its own timeout.
  for (let n = 1, tries = [], at = resumeAt(run.result, left.length); at !== -1 && !stalled(tries); n += 1, at = resumeAt(run.result, left.length)) {
    const standing = commands.length - left.length + at;
    left = left.slice(at);
    run = await runOnce(stage, left, { tddPhase, item: cutOffItem(item, n), round, spawn });
    whole = resumedRecord(whole, standing, run.result);
    tries = stillRunning(run.result) ? [] : withTry(tries, left.length);
  }
  return { ...run, whole };
}

async function runOnce(stage, commands, { tddPhase, item, round, spawn }) {
  phase('runner');
  const role = 'runner';
  const pbKey = buildKey({ stage, role, item, round, attempt: pbArgs.attempt });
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
  const result = await spawn(prompt, { agentType: 'pairingbuddy:runner', label, schema: RUNNER_SCHEMA });
  return { pbKey, label, result };
}

// What a stage that reviewed its work tells the session first: review, how each finding ended (lensAttack's review), then
// result, what the stage ends with: the artifact the last kept fix wrote, else the stage's own first return. The round's
// pre-fix lists stay behind these, under lensAttack.
const endState = (lensResult, result) => ({ review: lensResult.review, result: lensResult.final ?? result });

// The early return for a lens round that stopped the stage, or null to carry on. Only a step-failed stop ends it here:
// a fix loop that reached its cap leaves its findings as is and the stage goes on.
async function fixStop(stage, lensResult, round) {
  const reason = fixStopReason(lensResult);
  if (reason === null) return null;
  const early = { started: true, stopReason: reason, review: lensResult.review, lensAttack: lensResult };
  const runner = await runCommands(stage, [`stage stop ${reason}`], { round });
  return { ...early, runner };
}

// ---------- how every stage ends ----------
// A stage's workflow never returns with its stage still active: pb then shows "its workflow ended without finishing", and
// a restart takes the same path (live safety net, 2026-12-04: the docs commit was refused for a red suite, the runner
// stopped there, and the stage returned as if it had finished). Its last step ends in pb's finish of this stage, a stop pb
// recorded, or a send-back.
// The one route of a red suite in every stage that needs green: pb stage back (its runner `back`, run here when not given),
// then where pb sent the run, a stop pb holds, or the stop of pb's refusal; null when pb went on with it (its mends
// stalled), and so does the stage.
async function suiteRedEnd(stage, { round, spawn = pbAgent, back = null }) {
  const ran = back ?? await runCommands(stage, ['stage back'], { round, item: 'end-back', spawn });
  const routed = sendBackRoute(ran.result);
  if (routed.route === 'go-on') return null;
  if (routed.route === 'sent-back') return { runner: ran, stopReason: null, sentBack: routed.to };
  if (routed.route === 'held') return { runner: ran, stopReason: routed.reason };
  return stopEnd(stage, routed.reason ?? STEP_STOPS.testsRed, { round, spawn });
}

const stopEnd = async (stage, reason, { round, spawn }) => ({ runner: await runCommands(stage, [`stage stop ${reason}`], { round, item: 'end-stop', spawn }), stopReason: reason });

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
  const routed = unfinishedRoute(last.result);
  if (routed.route === 'run-held') return { runner: last, stopReason: STEP_STOPS.runStopped };
  if (routed.route === 'suite-red') return (await suiteRedEnd(stage, { round, spawn })) ?? stopEnd(stage, STEP_STOPS.stepFailed, { round, spawn });
  // A finish pb refused is a step that failed; one pb never answered, twice, is a reply the stage could not read.
  return stopEnd(stage, routed.reason, { round, spawn });
}

// Runs a stage's last step (its commands end in stage finish) and settles how it ended. ranByHook: the record of the
// agent's return these commands rode on, when they did.
async function endStage(stage, commands, { round = 1, spawn = pbAgent, ranByHook = null } = {}) {
  return settleEnd(stage, await runCommands(stage, commands, { round, spawn, ranByHook }), { round, spawn });
}

// The fields a stage's return takes from how it ended: its last runner, the stop (when there is one) and the send-back.
const endOutcome = (end) => ({ runner: end.runner, ...(end.stopReason === null ? {} : { stopReason: end.stopReason }), ...(end.sentBack === undefined ? {} : { sentBack: end.sentBack }) });
