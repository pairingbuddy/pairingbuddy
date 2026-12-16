// What the pane, the band and /pb-questions show of the parked units that wait on the human, and the choices the human has
// for each. Pure, with no node: imports, so the mod can load it. The CLI's pb human parked records each choice.
import { retryLater } from "./auto-route.mjs";
import { currentCommentWording } from "./pr-comment.mjs";
import { parkedPaths } from "./parked-paths.mjs";
import { typedRule } from "./typed-answer.mjs";

export const PUBLISH_CHOICE = "Publish";
export const KEEP_LOCAL_CHOICE = "Keep it local";
export const GO_ON_CHOICE = "Go on";

// The word pb human parked takes for a choice shown here; typed words for a unit waiting to publish are a rework.
export const CHOICE_WORDS = { [PUBLISH_CHOICE]: "publish", [KEEP_LOCAL_CHOICE]: "keep-local", [GO_ON_CHOICE]: "go-on" };

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// The human task's answer is theirs to do, not a pb word: they do it and tick its box in the plan.
export const TICK_ANSWER = "tick its box";

// How the ask names each answer: a choice's label, or the words the ask says it in.
export const ANSWER_NAMES = { publish: PUBLISH_CHOICE, "keep-local": KEEP_LOCAL_CHOICE, "go-on": GO_ON_CHOICE, rework: "type what should change" };

// The word pb human parked takes for a question's choice: its label in lower case, one word ("Go on" is go-on).
export const answerWord = (label) => String(label).trim().toLowerCase().replace(/\s+/g, "-");

// The word pb human parked takes for what the human picked in /pb-questions' dialog for a parked unit, or null when the
// reply is none of its choices (typed words, which for a unit waiting to publish are a rework).
export function replyWord(wait, reply) {
  if (Object.hasOwn(CHOICE_WORDS, reply) && (wait?.options ?? []).includes(reply)) return CHOICE_WORDS[reply];
  return (wait?.options ?? []).includes(reply) ? answerWord(reply) : null;
}

// The answers that apply to a parked unit: the pb human parked words, or TICK_ANSWER for a human task. Every parked unit has
// at least one. go-on applies to every unit that waits on no question of its own (a stop, a hold pb set, pb's own failure
// with or without retries left, a unit set aside): it clears the hold and puts the unit back in the queue. A question's
// choices are its labels as words (answerWord), so "Go on" at a wait after the human's stop is go-on there too.
export function parkedAnswers(entry, ledger) {
  if (entry?.kind === "publish" && ledger?.needsHuman?.gate === "G:publish") return ["publish", "keep-local", "rework"];
  if (entry?.kind === "decision" && ledger?.needsHuman) {
    const labels = (ledger.needsHuman.question?.options ?? []).map(({ label }) => label).filter((label) => typeof label === "string");
    const words = labels.length > 0 ? labels.map(answerWord) : ["approve", "redo", "stop"];
    const typed = typedWord(ledger.needsHuman);
    return words.includes(typed) ? words : [...words, typed];
  }
  if (entry?.kind === "human-task" && typeof entry.why === "string") return [TICK_ANSWER];
  return ["go-on"];
}

// What words typed in place of a choice do for a parked unit, by the one rule (typed-answer.mjs): { word, does }, word the
// answer pb human parked records them as (pb human parked <id> <word> <words>), does what the help line says of it. A unit
// waiting to publish takes them as what to rework.
const typedWord = (needsHuman) => answerWord(typedRule(needsHuman, "").answer);
const PUBLISH_TYPED = { word: "rework", does: "say what should change first: pb reworks it, then asks again." };
const typedAt = (needsHuman) => ({ word: typedWord(needsHuman), does: typedRule(needsHuman, "").does });

// A question asked while the unit was open may name the line for the open unit (pb human approve <gate>); once the unit is
// parked only pb human parked answers it, so the line names that, with the rest of the typed line kept as it was.
export function parkedQuestionText(text, { id, kind }, gate) {
  return String(text ?? "").replaceAll(`human approve ${gate}`, `human parked ${id} ${kind === "publish" ? "publish" : "approve"}`);
}

// A G:publish question stored before only the unit's own answered questions were listed (questions.mjs handledQuestions)
// may hold the plan's answered lines, about another unit's work: they are left out of the parked unit's ask.
const PLAN_ANSWERED = /^Answered by (you|pb) \(the plan\): /;
const ownLines = (text) => String(text ?? "").split("\n").filter((line) => !PLAN_ANSWERED.test(line)).join("\n");

// A parked unit as the human is asked about it, or null when it waits on nobody. entry is its parked.json, ledger its run's
// ledger (null when it has none). Every path the ask names is the parked unit's own copy (parked-paths.mjs): the run's
// files under the root belong to whatever unit is open now.
export function parkedWait(entry, ledger) {
  const wait = waitOf(entry, ledger);
  return wait === null ? null : { ...wait, what: parkedPaths(wait.what, entry.id), ask: parkedPaths(wait.ask, entry.id) };
}

function waitOf(entry, ledger) {
  const base = { id: entry?.id, unit: entry?.unit ?? entry?.branch ?? "a unit", kind: entry?.kind };
  if (entry?.kind === "publish" && ledger?.needsHuman?.gate === "G:publish") {
    const asked = parkedQuestionText(oneLine(currentCommentWording(ownLines(ledger.needsHuman.question?.question ?? entry.question?.question ?? ""))), entry, "G:publish");
    return { ...base, what: "its pull request waits for your approval", ask: `"${base.unit}" is ready and waits for your approval to publish it. ${asked}\n\nPick ${PUBLISH_CHOICE} or ${KEEP_LOCAL_CHOICE}, or type what should change first: pb reworks it, then asks again.`, options: [PUBLISH_CHOICE, KEEP_LOCAL_CHOICE], typed: PUBLISH_TYPED };
  }
  if (entry?.kind === "decision" && ledger?.needsHuman) {
    const options = (ledger.needsHuman.question?.options ?? []).map(({ label }) => label).filter((label) => typeof label === "string");
    return { ...base, what: `it waits for you at ${ledger.needsHuman.gate}`, ask: parkedQuestionText(`"${base.unit}" waits for you at ${ledger.needsHuman.gate}: ${oneLine(ledger.needsHuman.reason)}. ${oneLine(ledger.needsHuman.question?.question)}`, entry, ledger.needsHuman.gate), options, typed: typedAt(ledger.needsHuman) };
  }
  if (entry?.kind === "decision" && ledger?.stop && entry.goOn !== true) {
    return { ...base, what: "its run stopped", ask: `"${base.unit}"'s run stopped: ${oneLine(ledger.stop.why ?? ledger.stop.reason)}. Pick ${GO_ON_CHOICE} to clear the stop, and pb takes the unit up again at the next task boundary.`, options: [GO_ON_CHOICE], typed: typedAt(null) };
  }
  // A hold pb set with no stop and no question in the run (a loop, a crash, a refusal): go on takes it up again.
  if (entry?.kind === "decision" && (entry.held === true || entry.selfFault === true) && entry.goOn !== true) {
    const why = oneLine(entry.failure ?? entry.why ?? "pb set it aside");
    const later = retryLater(entry) ? " pb tries it again on its own once no other work is left." : "";
    return { ...base, what: "pb set it aside", ask: `pb set "${base.unit}" aside: ${why}.${later} Pick ${GO_ON_CHOICE} and pb takes the unit up again at the next task boundary.`, options: [GO_ON_CHOICE], typed: typedAt(null) };
  }
  if (entry?.kind === "human-task" && typeof entry.why === "string") return { ...base, what: entry.why, ask: `"${base.unit}" waits for you: ${entry.why}. Do it and tick its box in the plan; pb takes the unit up again at the next task boundary.`, options: [] };
  return null;
}

// The pane's and band's line for the parked units waiting on the human, or null when none does.
export function parkedLine(waits) {
  if (!Array.isArray(waits) || waits.length === 0) return null;
  const each = waits.map(({ unit, what }) => `${unit} (${what})`).join(", ");
  return `${waits.length === 1 ? "1 parked unit waits" : `${waits.length} parked units wait`} for you: ${each}`;
}

// The dialog's header holds at most DIALOG_HEADER_MAX characters, and a longer one is cut (live, 2026-12-16: "Parked 1 of 2"
// showed as "Parked 1 of "). The place and the count always fit: "<label> 1 of 2", else "<label> 1/2", else "1/2".
export const DIALOG_HEADER_MAX = 12;
export function dialogHeader(label, at, total) {
  return [`${label} ${at} of ${total}`, `${label} ${at}/${total}`, `${at}/${total}`].find((header) => header.length <= DIALOG_HEADER_MAX) ?? `${at}/${total}`.slice(-DIALOG_HEADER_MAX);
}
