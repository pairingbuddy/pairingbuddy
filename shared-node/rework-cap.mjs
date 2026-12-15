// The cap on reworks born of a review. A task's final review can leave findings, and under auto they could open a new
// task whose own review leaves smaller ones, and so on (live: one unit went Rework 3e to 3j over a day, each opened from
// the last one's review, until the human capped it by hand). A rework opened from a review of a rework is a follow-up, and
// a unit has FOLLOW_UPS of them in a row (shared-node/auto-route.mjs owns the cap). The follow-up's review opens no
// rework: its findings are open notes on the unit, one line each, and G:publish lists them for the human, who can still
// ask for another rework there. Pure, with no imports but pure modules, so the mod can load it.
import { reworkIsLast, reworkMayOpen } from "./auto-route.mjs";
import { SETTLED_ANSWER, taskTitle } from "./questions.mjs";

const TASK_END = "G:task-end";

const listed = (value) => (Array.isArray(value) ? value : []);

// The task left findings for review: G:task-end set a question aside for it, or open notes.
const leftReview = (unit, title) => {
  const name = taskTitle(title);
  return listed(unit.questions).some((q) => q.gate === TASK_END && q.task === name) || listed(unit.openNotes).some((n) => n.task === name);
};

// The human answered a question after `since` (an ISO time): the next task may be what they asked for. pb's own answers
// and the human's close of probably-settled questions ask for nothing. With no time, nothing counts.
const humanSpokeSince = (unit, since) =>
  typeof since === "string" && listed(unit.questions).some((q) => typeof q.answer === "string" && q.answeredBy !== "pb" && q.answer !== SETTLED_ANSWER && typeof q.answeredAt === "string" && q.answeredAt > since);

// Whether the task opening now is born of a review. A plan's task is only when it is the rework pb settled from its own
// answer (the human's answer is theirs to ask). A task with no plan (the session wrote it) is when the unit's last task
// left findings for review and the human said nothing since it ended.
export function openedFromReview(unit, { planTitle = "" } = {}) {
  if (typeof planTitle === "string" && planTitle !== "") {
    return listed(unit.questions).some((q) => q.settled === "rework" && q.rework === planTitle && q.answeredBy === "pb");
  }
  const last = listed(unit.tasks).at(-1);
  return last !== undefined && leftReview(unit, last.title) && !humanSpokeSince(unit, last.endedAt);
}

// How many of the unit's last tasks were born of a review, in a row.
export function reviewReworksInRow(tasks) {
  let count = 0;
  for (const task of [...listed(tasks)].reverse()) {
    if (task?.fromReview !== true) break;
    count += 1;
  }
  return count;
}

// Opening a task born of a review past the cap is refused: the follow-up's findings are open notes for the human.
export const reworkRefused = (unit, fromReview) => fromReview === true && !reworkMayOpen(reviewReworksInRow(unit.tasks) + 1);

// The run open now (unit.openedFromReview, set at pb run open) is the last of its row, so G:task-end turns its review's
// findings into open notes instead of questions that could open another rework.
export const followUpAtCap = (unit) => unit?.openedFromReview === true && reworkIsLast(reviewReworksInRow(unit.tasks) + 1);

// Reworks settled from pb's own answers that have not run yet: each takes its place in the row before the next one.
const pendingReworks = (unit) => {
  const ran = new Set(listed(unit.tasks).map(({ title }) => title));
  return listed(unit.questions).filter((q) => q.settled === "rework" && q.answeredBy === "pb" && !ran.has(q.rework)).length;
};

// pb's own rework answer would add a task past the cap: it is settled as an open note instead. The human's answer always
// settles as they asked.
export const settlesAsNote = (unit, question) => question?.answeredBy === "pb" && !reworkMayOpen(reviewReworksInRow(unit.tasks) + pendingReworks(unit) + 1);

// How long one open note may be.
export const NOTE_MAX = 200;
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const bounded = (text) => (text.length <= NOTE_MAX ? text : `${text.slice(0, NOTE_MAX - 1).trimEnd()}…`);

// An item's words without the question it ends on: what is left, not what to decide.
const withoutAsk = (text) => {
  const statement = text.replace(/\s*[^.?!]*\?$/, "").trim();
  return statement === "" ? text : statement;
};

// The items G:task-end would have set aside, as open notes of the task: one per finding an item names (its gist and
// where), else the item's own words.
export function openNotes(items, task) {
  const name = taskTitle(task);
  return listed(items).flatMap((item) => {
    const findings = listed(item?.findings).map(oneLine).filter((line) => line !== "");
    const lines = findings.length > 0 ? findings : [withoutAsk(oneLine(item?.ambiguity))].filter((line) => line !== "");
    return lines.map((line) => ({ task: name, note: bounded(line) }));
  });
}

// What pb run open says when it refuses a review-born task past the cap: notes, how many open notes the unit holds, and
// publish, the command that opens its publish run.
export const reworkCapRefusal = (notes, publish) => {
  const left = notes > 0 ? `The findings it left are open notes on the unit (${notes} of them), and G:publish lists them` : "What its review left waits on the unit's questions, and G:publish asks them";
  return `this task would be a rework opened from the review of a follow-up, and a unit has one follow-up in a row. ${left} for the human, who can ask for another rework there. Nothing was opened: open the publish run with ${publish}`;
};
