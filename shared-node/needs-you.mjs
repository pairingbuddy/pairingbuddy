// What still needs the human now, read the same way by the report, the pane, the band, pb status and G:publish, so no
// surface shows an entry another has already let go. An entry stops being current once it is answered, cleared,
// superseded by a later event, or ended with its task; the report then lists it under a short "resolved" list instead.
// Pure, with no node: imports, so the mod can load it.
import { kindOf, pendingProposals } from "./human-queue.mjs";
import { holdsDoubt } from "./questions.mjs";
import { cutAtWord } from "./lens-round.mjs";
import { capHolds, capWaitWords } from "./unfinished-cap.mjs";
import { DECISION_STOPS, HUMAN_STOPPED } from "./stop-codes.mjs";
import { ANSWERED_NEXT } from "./glance.mjs";

const listed = (unit) => (Array.isArray(unit?.questions) ? unit.questions : []);
const isAnswered = (question) => typeof question?.answer === "string";

// The unit's questions as what they ask of the human: the open ones to ask one by one, the open ones a task that ended
// green probably settled (closed at once from /pb-questions), and the answered ones, which need nothing more. Only questions.
export function unitNeeds(unit) {
  const questions = listed(unit).filter((entry) => kindOf(entry) === "question");
  const open = questions.filter((question) => !isAnswered(question));
  return {
    ask: open.filter((question) => question.likelySettled !== true),
    settled: open.filter((question) => question.likelySettled === true),
    answered: questions.filter(isAnswered),
  };
}

// The line that stands for the probably settled questions wherever they are counted rather than asked one by one.
export const settledLine = (count) => `${count} ${count === 1 ? "question is" : "questions are"} probably settled: the tasks that raised them ended with the full suite passing. Close them at once from /pb-questions.`;

// What the pane, the band, pb status and the report count: every open question the unit lists, and how many of them are
// probably settled.
export function questionCounts(unit) {
  const { ask, settled } = unitNeeds(unit);
  return { open: ask.length + settled.length, settled: settled.length };
}

// What waits for the human, the one count the pane's FOR YOU row, the band's marker and /pb-questions all read, so their
// numbers always agree. need: the parked units that wait on the human (each needs an answer, or a [HUMAN] task done) and
// the open questions not probably settled; settled: the open questions a task that ended green probably settled, which one
// choice in /pb-questions closes. names: what needs the human, parked units first, then each question's doubt.
// questions: the unit's question list (answered ones are left out here); parked: the parked units' waits (parked-view.mjs);
// unitName: the open unit's name, which a question raised between tasks is named by.
// unfinished: { count, cap } of the cap on unfinished units (unfinished-cap.mjs); capped, the number of parked units that
// wait, is set only while the cap holds and every unfinished unit waits on the human, so no new unit opens until one finishes.
// stop: the open run's stop, when one stands; then stopState says where it stands (stopStanding) and, once answered, what
// comes next, so no surface calls an answered stop "waiting for you".
// approvals: the summary (approval-summary.mjs) of each config change that waits on the human's apply or refuse, which
// /pb-questions asks too.
export function forYou({ questions = [], parked = [], unitName, unfinished, stop = null } = {}) {
  const { ask, settled } = unitNeeds({ questions });
  const waits = Array.isArray(parked) ? parked : [];
  const approvals = pendingProposals({ questions }).map(({ summary }) => summary);
  const names = counted([...waits.map((wait) => oneLine(wait?.unit)), ...ask.map((question) => questionLabel(question, unitName)), ...approvals.map(() => CONFIG_CHANGE)].filter(Boolean));
  const capped = waits.length > 0 && capHolds(unfinished ?? {}) && waits.length >= unfinished.count;
  const standing = stopStanding(stop, questions);
  return { need: waits.length + ask.length + approvals.length, settled: settled.length, names, ...(approvals.length > 0 ? { approvals } : {}), ...(capped ? { capped: waits.length } : {}), ...(standing === null ? {} : { stopState: { standing, ...(standing === ANSWERED ? { next: ANSWERED_NEXT } : {}) } }) };
}

// ---------- a stop the human answered ----------
// Live (2026-12-18): a task stopped as tests-not-built, the session asked the human about it, and the human answered every
// question in /pb-questions; the pane, the band and the status line still said WAITING FOR YOU, since that came from the
// run's stop, which no answer touched. A question the session asks while a stop stands is linked to it (question.forStop:
// { code, seq }), so the stop is answered once every question it raised is: the answers are in, and the session goes on
// (pb status --action clears the stop and the task goes back, as pb stage fail and pb task end would).

// The stops that ask the human: every decision stop (stop-codes.mjs DECISION_STOPS) but the human's own, which they lift.
const ASKING_STOPS = DECISION_STOPS.filter((code) => code !== HUMAN_STOPPED);
export const ANSWERED = "answered";
const WAITING = "waiting";
export { ANSWERED_NEXT };

// The link a question raised at this stop carries.
export const stopLink = (stop) => ({ code: stop.code, seq: stop.seq });

// The questions raised at this stop: linked to its code and seq, so an answer to an earlier stop answers nothing here.
export const linkedToStop = (stop, questions) => (Array.isArray(questions) ? questions : []).filter((question) => question?.forStop?.code === stop?.code && question?.forStop?.seq === stop?.seq);

// Where a stop stands: "answered" once it asks the human and every question it raised has an answer; else "waiting"; null
// with no stop.
export function stopStanding(stop, questions) {
  if (!stop || typeof stop !== "object") return null;
  if (!ASKING_STOPS.includes(stop.code)) return WAITING;
  const linked = linkedToStop(stop, questions);
  return linked.length > 0 && linked.every(isAnswered) ? ANSWERED : WAITING;
}

// The ledger the views read: one whose stop is answered marked stopAnswered (glance.mjs reads the mark), any other as it is.
export function withAnsweredStop(ledger, questions) {
  if (!ledger?.stop || stopStanding(ledger.stop, questions) !== ANSWERED) return ledger;
  return { ...ledger, stopAnswered: true };
}

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// A task title's id: what comes before its first ": " ("Mend 2 in feat/x" of "Mend 2 in feat/x: resolve …"), else the title.
const TASK_ID = /^([^:]{1,60}):\s/;
const BETWEEN_TASKS = "between tasks";

// A question as a short label of what it is about, never the start of its text (live, 2026-12-16: "pb unit rebase left merge
// 992a472 with…" stood in the names): its header, else the id of the task it was raised in, else, raised between tasks,
// the unit it belongs to.
export function questionLabel(question, unitName) {
  const header = oneLine(question?.header);
  if (header) return header;
  const task = oneLine(String(question?.task ?? "").split("\n")[0]).replace(/\*\*/g, "");
  if (task && task !== BETWEEN_TASKS) return TASK_ID.exec(task)?.[1].trim() ?? task;
  return oneLine(unitName) || `a question ${BETWEEN_TASKS}`;
}

// The same label twice is one name with its count ("Task 1 ×2"), at the place of its first.
function counted(names) {
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name));
}
const CONFIG_CHANGE = "config change";
const needWords = (need) => `${need} ${need === 1 ? "needs" : "need"}`;
const SETTLED_WORDS = "probably settled, one click to close";
const ANSWER_WHERE = "/pb-questions";

// The split as one phrase: "4 need your answer, 13 probably settled".
export function forYouSummary({ need, settled }) {
  const head = need > 0 ? `${needWords(need)} your answer` : "nothing needs your answer";
  return settled > 0 ? `${head}, ${settled} probably settled` : head;
}

// The FOR YOU row's first line, or null when nothing waits (then there is no row). With only probably settled questions it
// is their line, with where to close them.
// At the cap with every unfinished unit waiting (capped), it says no new unit opens until one finishes.
export function forYouHead({ need, settled, capped = 0 }) {
  if (capped > 0) return `${capWaitWords(capped)} · ${ANSWER_WHERE}`;
  if (need > 0) return `${needWords(need)} your answer · ${ANSWER_WHERE}`;
  return settled > 0 ? `${settled} ${SETTLED_WORDS} · ${ANSWER_WHERE}` : null;
}

// The row's dimmer line for the probably settled questions beside some that need an answer, else null.
export const forYouSettled = ({ need, settled }) => (need > 0 && settled > 0 ? `${settled} ${SETTLED_WORDS}` : null);

// The names line: at most FOR_YOU_NAMES names, each cut at a word to NAME_MOST cells with an ellipsis, then "+k more";
// never wider than width (names give way to the count first, then the one left is cut). null with no names.
const FOR_YOU_NAMES = 3;
const NAME_MOST = 40;
const ELLIPSIS = "…";
const cells = (text) => [...text].length;
const cutName = (name, room) => (cells(name) <= room ? name : room <= cells(ELLIPSIS) ? ELLIPSIS : `${cutAtWord(name, room - cells(ELLIPSIS))}${ELLIPSIS}`);
export function forYouNames(names, width) {
  if (!Array.isArray(names) || names.length === 0) return null;
  const room = width > 0 ? width : Infinity;
  const line = (shown, cutLast = Infinity) => {
    const more = names.length - shown.length;
    const tail = more > 0 ? [`+${more} more`] : [];
    const kept = shown.map((name, i) => cutName(name, i === shown.length - 1 ? Math.min(NAME_MOST, cutLast) : NAME_MOST));
    return [...kept, ...tail].join(" · ");
  };
  for (let count = Math.min(FOR_YOU_NAMES, names.length); count >= 1; count--) {
    const text = line(names.slice(0, count));
    if (cells(text) <= room) return text;
  }
  // One name, cut to the room the count leaves it; else the count alone, cut at the edge as a last resort.
  const tail = names.length > 1 ? ` · +${names.length - 1} more` : "";
  const left = room - cells(tail);
  if (left > cells(ELLIPSIS)) return line(names.slice(0, 1), left);
  return [...`+${names.length} more`].slice(0, room).join("");
}

// The band's marker while something needs the human: the longest form that fits the room, else none. At the cap with every
// unfinished unit waiting (capped), its longest form says no new unit opens.
const MARK = "◆";
export function forYouMarker(need, room, capped = 0) {
  if (!(need > 0)) return "";
  const cap = capped > 0 ? [`${MARK} ${capped} wait for you; no new unit · ${ANSWER_WHERE}`] : [];
  const forms = [...cap, `${MARK} ${needWords(need)} you · ${ANSWER_WHERE}`, `${MARK} ${needWords(need)} you`, `${MARK} ${need}`];
  return forms.find((form) => !(room > 0) || cells(form) <= room) ?? forms.at(-1);
}

// Where a doubt an auto pass set aside stands, as its unit question says: "ask" while it is open, "settled" once a task
// that ended green probably settled it, "answered" once the human answered it. A doubt the unit does not hold, or with
// no unit known, is still asked.
export function deferredStanding({ ambiguity }, unit) {
  const question = listed(unit).find((each) => holdsDoubt(each, ambiguity));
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
    else if (entry.kind === "finding" && entry.round < latest.get(entry.stage)) resolved.push({ ...entry, why: RESOLVED_WHY.reviewedAgain });
    else items.push(entry);
  }
  // Findings a task left as is when it ended under the auto policy: the pull request's gate asks over them, so here they are one line.
  const findingsLeft = grouped(items, "findings-left", items.filter((item) => item.kind === "finding" && item.taskEnded === "auto"));
  // Tests that passed before their code, to look over by hand: one line, the names in the report's TESTS. A test kept as a
  // guard with no human to ask is a decision, so it stays its own entry.
  return { items: grouped(findingsLeft, "covered-group", findingsLeft.filter((item) => item.kind === "covered" && item.guard !== NO_HUMAN_GUARD)), resolved };
}
