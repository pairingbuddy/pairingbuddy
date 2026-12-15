// What the pane, the band and /pb-questions show of the parked units that wait on the human, and the choices the human has
// for each. Pure, with no node: imports, so the mod can load it. The CLI's pb human parked records each choice.
import { retryLater } from "./auto-route.mjs";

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

// The answers that apply to a parked unit: the pb human parked words, or TICK_ANSWER for a human task. Every parked unit has
// at least one. go-on applies to every unit that waits on no question of its own (a stop, a hold pb set, pb's own failure
// with or without retries left, a unit set aside): it clears the hold and puts the unit back in the queue.
export function parkedAnswers(entry, ledger) {
  if (entry?.kind === "publish" && ledger?.needsHuman?.gate === "G:publish") return ["publish", "keep-local", "rework"];
  if (entry?.kind === "decision" && ledger?.needsHuman) {
    const labels = (ledger.needsHuman.question?.options ?? []).map(({ label }) => label).filter((label) => typeof label === "string");
    return labels.length > 0 ? labels : ["approve", "redo", "stop"];
  }
  if (entry?.kind === "human-task" && typeof entry.why === "string") return [TICK_ANSWER];
  return ["go-on"];
}

// A parked unit as the human is asked about it, or null when it waits on nobody. entry is its parked.json, ledger its run's
// ledger (null when it has none).
export function parkedWait(entry, ledger) {
  const base = { id: entry?.id, unit: entry?.unit ?? entry?.branch ?? "a unit", kind: entry?.kind };
  if (entry?.kind === "publish" && ledger?.needsHuman?.gate === "G:publish") {
    const asked = oneLine(ledger.needsHuman.question?.question ?? entry.question?.question ?? "");
    return { ...base, what: "its pull request waits for your approval", ask: `"${base.unit}" is ready and waits for your approval to publish it. ${asked}\n\nPick ${PUBLISH_CHOICE} or ${KEEP_LOCAL_CHOICE}, or type what should change first: pb reworks it, then asks again.`, options: [PUBLISH_CHOICE, KEEP_LOCAL_CHOICE] };
  }
  if (entry?.kind === "decision" && ledger?.needsHuman) {
    const options = (ledger.needsHuman.question?.options ?? []).map(({ label }) => label).filter((label) => typeof label === "string");
    return { ...base, what: `it waits for you at ${ledger.needsHuman.gate}`, ask: `"${base.unit}" waits for you at ${ledger.needsHuman.gate}: ${oneLine(ledger.needsHuman.reason)}. ${oneLine(ledger.needsHuman.question?.question)}`, options };
  }
  if (entry?.kind === "decision" && ledger?.stop && entry.goOn !== true) {
    return { ...base, what: "its run stopped", ask: `"${base.unit}"'s run stopped: ${oneLine(ledger.stop.why ?? ledger.stop.reason)}. Pick ${GO_ON_CHOICE} to clear the stop, and pb takes the unit up again at the next task boundary.`, options: [GO_ON_CHOICE] };
  }
  // A hold pb set with no stop and no question in the run (a loop, a crash, a refusal): go on takes it up again.
  if (entry?.kind === "decision" && (entry.held === true || entry.selfFault === true) && entry.goOn !== true) {
    const why = oneLine(entry.failure ?? entry.why ?? "pb set it aside");
    const later = retryLater(entry) ? " pb tries it again on its own once no other work is left." : "";
    return { ...base, what: "pb set it aside", ask: `pb set "${base.unit}" aside: ${why}.${later} Pick ${GO_ON_CHOICE} and pb takes the unit up again at the next task boundary.`, options: [GO_ON_CHOICE] };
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
