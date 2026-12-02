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

// The line that stands for the probably settled questions wherever they are counted rather than asked one by one.
export const settledLine = (count) => `${count} ${count === 1 ? "question is" : "questions are"} probably settled: the tasks that raised them ended with the full suite passing. Close them at once from /pb-questions.`;

// What the pane, the band, pb status and the report count: every open question (the ones only counted included) and how
// many of them are probably settled.
export function questionCounts(unit) {
  const { ask, settled } = unitNeeds(unit);
  const more = Number.isInteger(unit?.questionsMore) ? unit.questionsMore : 0;
  return { open: ask.length + settled.length + more, settled: settled.length };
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

// A test pb kept as a regression guard because no human was there to ask (report.mjs NO_HUMAN_GUARD).
const NO_HUMAN_GUARD = "no-human";

// Why an entry stopped needing the human, in the words the report's resolved list shows.
export const RESOLVED_WHY = {
  reviewedAgain: "the review ran again later",
  answered: "you answered it",
  wentOn: "the run went on after it",
};

// The latest round of each review, by stage: a finding of an earlier round of the same review was looked at again.
function latestRounds(entries) {
  const latest = new Map();
  for (const { kind, stage, round } of entries) if (kind === "finding" && !(latest.get(stage) >= round)) latest.set(stage, round);
  return latest;
}

// One entry standing for a group, at the place its first member had: the members are still listed in full elsewhere (the
// report's REVIEW, TESTS), so a long run of them is one line with a count.
// A group of one says less than its member, so one stays as it is.
function grouped(items, kind, members) {
  if (members.length < 2) return items;
  const at = items.indexOf(members[0]);
  const rest = items.filter((item) => !members.includes(item));
  return [...rest.slice(0, at), { kind, key: kind, count: members.length, members }, ...rest.slice(at)];
}

// Entries: { kind, key, label, ... } in the order the report lists them. Returns the entries still current, and the ones
// that stopped being current, each with why.
// A finding carries its review's stage and round, and taskEnded: "human" or "auto" once its task's end gate passed.
// A set-aside doubt ({ kind: "deferred", ambiguity }) stands as its unit question does (deferredStanding): a probably settled
// one is left to the line that counts them.
export function needsYou(entries = [], { unit = null } = {}) {
  const latest = latestRounds(entries);
  const items = [];
  const resolved = [];
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(`${entry.kind} ${entry.key}`)) continue;
    seen.add(`${entry.kind} ${entry.key}`);
    const standing = entry.kind === "deferred" ? deferredStanding(entry, unit) : null;
    if (standing === "answered") resolved.push({ ...entry, why: RESOLVED_WHY.answered });
    else if (standing === "settled") continue;
    else if (entry.kind === "stall" && entry.standing === false) resolved.push({ ...entry, why: RESOLVED_WHY.wentOn });
    else if (entry.kind === "finding" && entry.round < latest.get(entry.stage)) resolved.push({ ...entry, why: RESOLVED_WHY.reviewedAgain });
    else items.push(entry);
  }
  // Findings a task left as is when it ended under the auto policy: the pull request's gate asks over them, so here they are one line.
  const findingsLeft = grouped(items, "findings-left", items.filter((item) => item.kind === "finding" && item.taskEnded === "auto"));
  // Tests that passed before their code, to look over by hand: one line, the names in the report's TESTS. A test kept as a
  // guard with no human to ask is a decision, so it stays its own entry.
  return { items: grouped(findingsLeft, "covered-group", findingsLeft.filter((item) => item.kind === "covered" && item.guard !== NO_HUMAN_GUARD)), resolved };
}
