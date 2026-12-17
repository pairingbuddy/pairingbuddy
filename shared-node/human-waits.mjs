// What a human's answer to a wait outside the gates does to the ledger, for the tap to record: the session asks the
// question pb stored in needsHuman, and only the human's AskUserQuestion result is taken, so a model never answers it.
import { ACCEPT_CONFIG, APPROVAL_GATE, CONFIRM_CONFIG, CONFIG_GATE, NOT_NOW, STOP_AT_CONFIG } from "./config-wait.mjs";
import { GO_ON_LABEL, GO_ON_WAIT, STAY_STOPPED_LABEL, recordAnswer, recordApproval } from "./gates.mjs";
import { HUMAN_STOPPED } from "./stop-codes.mjs";
import { validatedConfigHash } from "./test-run.mjs";

const REDO = "redo";

// The wait's time, kept so it stays waiting and never reads as work.
const keptWait = (ledger, gate, answeredAt) => {
  const { askedAt } = ledger.needsHuman;
  return typeof askedAt === "string" ? [...(ledger.gateWaits ?? []), { gate, askedAt, answeredAt }] : ledger.gateWaits;
};

const answered = (ledger, gate, answeredAt) => {
  const gateWaits = keptWait(ledger, gate, answeredAt);
  return { ...ledger, needsHuman: null, ...(gateWaits === undefined ? {} : { gateWaits }) };
};

// Accept pins test-config.json as it is now. validatedConfigHash refuses a file no test run can use, and then nothing is
// recorded: the wait stands. Stop is the human's own stop.
function answerConfig(ledger, answer, { root, answeredAt }) {
  if (answer === STOP_AT_CONFIG) return { ...answered(ledger, CONFIG_GATE, answeredAt), stop: { code: HUMAN_STOPPED, reason: "the human answered stop when the test settings changed", seq: ledger.seq + 1 } };
  const newHash = validatedConfigHash(root);
  const acceptances = newHash === ledger.configHash ? {} : { configHash: newHash, configAcceptances: [...(ledger.configAcceptances ?? []), { oldHash: ledger.configHash, newHash, seq: ledger.seq + 1 }] };
  return { ...answered(ledger, CONFIG_GATE, answeredAt), ...acceptances };
}

// The ledger with the stop the human's own answer at gate set lifted; any other stop stands.
const withoutOwnStop = (ledger, gate) => (ledger.gates[gate]?.answer === "stop" ? { ...ledger, stop: null } : ledger);

// Go on approves the gate the human stopped at, as theirs, and lifts their stop; Stay stopped only ends the question.
// Redo, what typed words answer here (typed-answer.mjs), lifts their stop and sends that gate's step back instead.
function answerGoOn(ledger, answer, { gates, answeredAt }) {
  const gate = ledger.needsHuman.gate;
  if (answer === STAY_STOPPED_LABEL) return answered(ledger, gate, answeredAt);
  if (answer === REDO) return recordAnswer(withoutOwnStop(ledger, gate), gate, REDO, gates, {}, answeredAt);
  return recordApproval(ledger, gate, gates, {}, answeredAt, "human");
}

// Confirm records the human's OK on a config_change with no config_globs, for this task; Not now only ends the question.
function answerApproval(ledger, answer, { answeredAt }) {
  const done = answered(ledger, APPROVAL_GATE, answeredAt);
  return answer === CONFIRM_CONFIG ? { ...done, configApproval: { source: "human" } } : done;
}

const WAITS = {
  [APPROVAL_GATE]: { answers: [CONFIRM_CONFIG, NOT_NOW], answer: answerApproval },
  [CONFIG_GATE]: { answers: [ACCEPT_CONFIG, STOP_AT_CONFIG], answer: answerConfig },
  [GO_ON_WAIT]: { answers: [GO_ON_LABEL, STAY_STOPPED_LABEL, REDO], answer: answerGoOn },
};

const waitOf = (ledger) => WAITS[ledger?.needsHuman?.wait ?? ledger?.needsHuman?.gate ?? ""];

// Whether the waiting needsHuman is one of these waits, not a gate's own question.
export const isHumanWait = (ledger) => waitOf(ledger) !== undefined;

// The ledger with the human's answer recorded, or the ledger as it was when the answer is none the wait offers.
// gates: the run's gates, which a go-on approval needs.
export function recordWaitAnswer(ledger, answer, { root, gates = [], answeredAt = new Date().toISOString() }) {
  const wait = waitOf(ledger);
  if (wait === undefined || !wait.answers.includes(answer)) return ledger;
  return wait.answer(ledger, answer, { root, gates, answeredAt });
}
