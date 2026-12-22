// What words the human typed in place of a listed choice do to a run, by the one rule (typed-answer.mjs), whichever way
// they came: the in-session answer (the tap), pb human approve <gate> <words>, or pb human parked <id> <answer> <words>.
import { appendGuidance, recordAnswer, redoNote } from "./gates.mjs";
import { isHumanWait, recordWaitAnswer } from "./human-waits.mjs";
import { withStatedType } from "./stated-type.mjs";
import { namedRoute, typedRule } from "./typed-answer.mjs";
import { taskTitle } from "./questions.mjs";
import { addAnsweredInUnit } from "./unit-files.mjs";

// The recorded ledger, with the route the words written at needsHuman name, when they name one.
export function withRoute(recorded, needsHuman, text) {
  const routeBack = namedRoute(needsHuman, text);
  return routeBack === null ? recorded : { ...recorded, routeBack };
}

// The ledger with the typed words recorded as the answer to the question it waits on. At G:type, a type the words name is
// added to the task as the human's stated type, so the redone classification is that type and the next G:type passes on it.
export function recordTyped(ledger, text, { root = null, gates, types = [], answeredAt = new Date().toISOString() }) {
  const { answer, taskType } = typedRule(ledger.needsHuman, text, types);
  const recorded = isHumanWait(ledger) ? recordWaitAnswer(ledger, answer, { root, gates, answeredAt }) : recordAnswer(ledger, ledger.needsHuman.gate, answer, gates, {}, answeredAt);
  const routed = withRoute(recorded, ledger.needsHuman, text);
  return taskType === null ? routed : { ...routed, task: withStatedType(routed.task, taskType) };
}

// The guidance entry that keeps the typed words. A step sent back gets them as its redo's note; otherwise (a config wait, a
// unit pb holds with no question) the step the run stands at reads them. ledger is the one that asked, null when none is left.
export function typedNote(ledger, text, gates, timestamp = new Date().toISOString()) {
  const asked = ledger?.needsHuman;
  if (asked && typedRule(asked, text).answer === "redo") return redoNote(ledger, gates, text, timestamp);
  const at = asked?.gate ?? "a unit pb held";
  return { agent: ledger?.stage?.name ?? "intake", timestamp, context: `the human's typed answer at ${at}`, feedback: text };
}

// Adds the typed words to root's guidance, which holds the unit they answered, and to its unit as the answer to what was
// asked, so every stage of the task reads them on top of its text.
export function addTypedNote(root, ledger, text, gates) {
  const note = typedNote(ledger, text, gates);
  appendGuidance(root, [note]);
  const asked = [ledger?.needsHuman?.question?.question, ledger?.needsHuman?.reason, ledger?.stop?.why, ledger?.stop?.reason].find((words) => typeof words === "string" && words.trim() !== "");
  if (typeof ledger?.task === "string") addAnsweredInUnit(root, { gate: ledger.needsHuman?.gate ?? "session", task: taskTitle(ledger.task), step: note.agent, ambiguity: asked ?? "What should change?", answer: text, answeredAt: note.timestamp });
}
