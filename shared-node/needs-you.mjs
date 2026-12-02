// What still needs the human now, read the same way by the report, the pane, the band, pb status and G:publish, so no
// surface shows an entry another has already let go. An entry stops being current once it is answered, cleared,
// superseded by a later event, or ended with its task; the report then lists it under a short "resolved" list instead.
// Pure, with no node: imports, so the mod can load it.

const listed = (unit) => (Array.isArray(unit?.questions) ? unit.questions : []);
const isAnswered = (question) => typeof question?.answer === "string";

// The unit's questions as what they ask of the human: the open ones to ask one by one, the open ones a task that ended
// green probably settled (closed at once from /pb-questions), and the answered ones, which need nothing more.
export function unitNeeds(unit) {
  const questions = listed(unit);
  const open = questions.filter((question) => !isAnswered(question));
  return {
    ask: open.filter((question) => question.likelySettled !== true),
    settled: open.filter((question) => question.likelySettled === true),
    answered: questions.filter(isAnswered),
  };
}

const same = (a, b) => String(a ?? "").trim() === String(b ?? "").trim();

// A question holds a doubt when the doubt is its text, or one of the repeats joined to it (a note is "step: ambiguity").
const holds = (question, ambiguity) => same(question.ambiguity, ambiguity) || (Array.isArray(question.notes) && question.notes.some((note) => String(note).trim().endsWith(String(ambiguity).trim())));

// Where a doubt an auto pass set aside stands, as its unit question says: "ask" while it is open, "settled" once a task
// that ended green probably settled it, "answered" once the human answered it. A doubt the unit does not hold, or with
// no unit known, is still asked.
export function deferredStanding({ ambiguity }, unit) {
  const question = listed(unit).find((each) => holds(each, ambiguity));
  if (question === undefined) return "ask";
  if (isAnswered(question)) return "answered";
  return question.likelySettled === true ? "settled" : "ask";
}

// Why an entry stopped needing the human, in the words the report's resolved list shows.
export const RESOLVED_WHY = {
  reviewedAgain: "the review ran again later",
};

// The latest round of each review, by stage: a finding of an earlier round of the same review was looked at again.
function latestRounds(entries) {
  const latest = new Map();
  for (const { kind, stage, round } of entries) if (kind === "finding" && !(latest.get(stage) >= round)) latest.set(stage, round);
  return latest;
}

// Entries: { kind, key, label, ... } in the order the report lists them. Returns the entries still current, and the ones
// that stopped being current, each with why.
export function needsYou(entries = []) {
  const latest = latestRounds(entries);
  const items = [];
  const resolved = [];
  for (const entry of entries) {
    if (entry.kind === "finding" && entry.round < latest.get(entry.stage)) resolved.push({ ...entry, why: RESOLVED_WHY.reviewedAgain });
    else items.push(entry);
  }
  return { items, resolved };
}
