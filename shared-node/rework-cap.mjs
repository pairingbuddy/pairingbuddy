// When reworks born of a review end. A task's final review can leave findings, and under auto they open a new task whose
// own review leaves some too, and so on (live: one unit went Rework 3e to 3j over a day, each opened from the last one's
// review, until the human capped it by hand). The row of reworks is a series of tries under the one stall rule
// (shared-node/limits.mjs): each try is what a review left, the task the row started from first, and the row goes on while
// its reviews leave fewer findings. Once it stalls, the last review opens no rework: its findings are open notes on the
// unit, one line each, and G:publish lists them for the human, who can still ask for another rework there. Pure, with no
// imports but pure modules, so the mod can load it.
import { stalled, withTry } from "./limits.mjs";
import { kindOf } from "./human-queue.mjs";
import { isHumanAnswer, taskTitle } from "./questions.mjs";

const TASK_END = "G:task-end";

const listed = (value) => (Array.isArray(value) ? value : []);

// What the task's review left: the questions G:task-end set aside for it, or its open notes.
const reviewLeft = (unit, title) => {
  const name = taskTitle(title);
  return listed(unit.questions).filter((q) => q.task === name && (q.gate === TASK_END || kindOf(q) === "note")).length;
};
const leftReview = (unit, title) => reviewLeft(unit, title) > 0;

// The human answered a question after `since` (an ISO time): the next task may be what they asked for. pb's own answers
// ask for nothing (isHumanAnswer). With no time, nothing counts.
const humanSpokeSince = (unit, since) =>
  typeof since === "string" && listed(unit.questions).some((q) => isHumanAnswer(q) && typeof q.answeredAt === "string" && q.answeredAt > since);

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

// The row's tries: what each review left, from the task the row started from to its last rework.
function rowTries(unit) {
  const tasks = listed(unit?.tasks);
  return tasks.slice(Math.max(0, tasks.length - reviewReworksInRow(tasks) - 1)).map(({ title }) => reviewLeft(unit, title));
}

// Opening a task born of a review once its row stalled is refused: the last review's findings are open notes for the human.
export const reworkRefused = (unit, fromReview) => fromReview === true && stalled(rowTries(unit));

// The run open now (unit.openedFromReview, set at pb run open) ends its row when what its review leaves now (left) stalls
// the row, so G:task-end turns those findings into open notes instead of questions that could open another rework.
export const followUpAtCap = (unit, left = null) => unit?.openedFromReview === true && stalled(withTry(rowTries(unit), left));

// Reworks settled from pb's own answers that have not run yet: each takes its place in the row before the next one.
const pendingReworks = (unit) => {
  const ran = new Set(listed(unit.tasks).map(({ title }) => title));
  return listed(unit.questions).filter((q) => q.settled === "rework" && q.answeredBy === "pb" && !ran.has(q.rework)).length;
};

// pb's own rework answer once the row stalled (a rework settled but not run yet counts as a try that made no progress) is
// settled as an open note instead. The human's answer always settles as they asked.
export const settlesAsNote = (unit, question) => question?.answeredBy === "pb" && stalled(Array.from({ length: pendingReworks(unit) }).reduce((tries) => withTry(tries), rowTries(unit)));

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// An item's words without the question it ends on: what is left, not what to decide.
const withoutAsk = (text) => {
  const statement = text.replace(/\s*[^.?!]*\?$/, "").trim();
  return statement === "" ? text : statement;
};

// The items G:task-end would have set aside, as open notes of the task: one per finding an item names (its gist and
// where), else the item's own words.
export function findingNotes(items, task) {
  const name = taskTitle(task);
  return listed(items).flatMap((item) => {
    const findings = listed(item?.findings).map(oneLine).filter((line) => line !== "");
    const lines = findings.length > 0 ? findings : [withoutAsk(oneLine(item?.ambiguity))].filter((line) => line !== "");
    return lines.map((line) => ({ task: name, note: line }));
  });
}

// What pb run open says when it refuses a review-born task past the cap: notes, how many open notes the unit holds, and
// publish, the command that opens its publish run.
export const reworkCapRefusal = (notes, publish) => {
  const left = notes > 0 ? `The findings it left are open notes on the unit (${notes} of them), and G:publish lists them` : "What its review left waits on the unit's questions, and G:publish asks them";
  return `this task would be a rework opened from a review, and the reworks in a row before it stopped leaving fewer findings. ${left} for the human, who can ask for another rework there. Nothing was opened: open the publish run with ${publish}`;
};
