// What a human's answer to a wait outside the gates does to the ledger, for the tap to record: the session asks the
// question pb stored in needsHuman, and only the human's AskUserQuestion result is taken, so a model never answers it.
import { GO_ON_LABEL, GO_ON_WAIT, STAY_STOPPED_LABEL, recordAnswer, recordApproval } from "./gates.mjs";
import { HUMAN_STOPPED } from "./stop-codes.mjs";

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

const WAITS = {
  [GO_ON_WAIT]: { answers: [GO_ON_LABEL, STAY_STOPPED_LABEL, REDO], answer: answerGoOn },
};

const waitOf = (ledger) => WAITS[ledger?.needsHuman?.wait ?? ledger?.needsHuman?.gate ?? ""];

// Whether the waiting needsHuman is one of these waits, not a gate's own question.
export const isHumanWait = (ledger) => waitOf(ledger) !== undefined;

// The ledger with the human's answer recorded, or the ledger as it was when the answer is none the wait offers.
// gates: the run's gates, which a go-on approval needs.
export function recordWaitAnswer(ledger, answer, { gates = [], answeredAt = new Date().toISOString() }) {
  const wait = waitOf(ledger);
  if (wait === undefined || !wait.answers.includes(answer)) return ledger;
  return wait.answer(ledger, answer, { gates, answeredAt });
}
