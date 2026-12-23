// When reworks born of a review end. A task's final review can leave findings, and under auto they open a new task whose
// own review leaves some too, and so on (live: one unit went Rework 3e to 3j over a day, each opened from the last one's
// review, until the human capped it by hand). The row of reworks is a series of tries under the stall rule's own test
// (ARCHITECTURE.md, Guardrail principles): a retry must bring something new. Each try is what a review left, the task the
// row started from first. A try brings something new when its review left a finding no try before it in the row left, or
// fewer findings than the fewest before it; one that left only findings an earlier try left is the same rework again, and
// the row ends there. It is never a count of reworks: a rework that addresses something new always opens. Once the row
// ends, the last review opens no rework: its findings are open notes on the unit, one line each, and G:publish lists them
// for the human, who can still ask for another rework there. A rework the session or the human settled is their answer,
// never refused or turned into a note. Pure, with no imports but pure modules, so the mod can load it.
import { kindOf } from "./human-queue.mjs";
import { FIXED_LATER_ANSWER, isHumanAnswer, taskTitle } from "./questions.mjs";

const TASK_END = "G:task-end";

const listed = (value) => (Array.isArray(value) ? value : []);

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// An item's words without the question it ends on: what is left, not what to decide.
const withoutAsk = (text) => {
  const statement = text.replace(/\s*[^.?!]*\?$/, "").trim();
  return statement === "" ? text : statement;
};

// A finding as the row compares it: its words without the task's title, the question it ends on, or its line numbers (a
// rework moves lines), so the same finding left again reads the same.
const findingKey = (text, name) => {
  let words = withoutAsk(oneLine(text));
  if (name !== "" && words.startsWith(name)) words = words.slice(name.length);
  return words.replace(/:\d+(?:\s*[-–]\s*\d+)?/g, "").replace(/^[\s:,-]+/, "").trim().toLowerCase();
};

// The findings an item names (its findings, else its own words), as keys.
const itemKeys = (item, name) => {
  if (kindOf(item) === "note") return [findingKey(item.note, name)];
  const findings = listed(item?.findings).filter((finding) => typeof finding === "string" && finding.trim() !== "");
  return (findings.length > 0 ? findings : [item?.ambiguity ?? ""]).map((text) => findingKey(text, name));
};

// What the task's review left: the questions G:task-end set aside for it, or its open notes, as finding keys. A question a
// later commit was found to have fixed (shared-node/stale-findings.mjs) left nothing.
const reviewLeft = (unit, title) => {
  const name = taskTitle(title);
  return listed(unit.questions)
    .filter((q) => q.task === name && (q.gate === TASK_END || kindOf(q) === "note") && q.answer !== FIXED_LATER_ANSWER)
    .flatMap((q) => itemKeys(q, name));
};
const leftReview = (unit, title) => reviewLeft(unit, title).length > 0;

// The human answered a question after `since` (an ISO time): the next task may be what they asked for. pb's own answers
// ask for nothing (isHumanAnswer). With no time, nothing counts.
const humanSpokeSince = (unit, since) =>
  typeof since === "string" && listed(unit.questions).some((q) => isHumanAnswer(q) && typeof q.answeredAt === "string" && q.answeredAt > since);

// Whether the task opening now is born of a review. A plan's task is only when it is the rework settled from pb's own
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

// The row's tries: what each review left (finding keys), from the task the row started from to its last rework.
function rowTries(unit) {
  const tasks = listed(unit?.tasks);
  return tasks.slice(Math.max(0, tasks.length - reviewReworksInRow(tasks) - 1)).map(({ title }) => reviewLeft(unit, title));
}

// Whether the row's last try brought nothing new: it left findings, every one of them left by a try before it in the row,
// and no fewer than the fewest any try before it left. A row of one try has nothing to repeat.
export function repeatsRow(tries) {
  const all = listed(tries).map(listed);
  if (all.length < 2) return false;
  const last = all.at(-1);
  const before = all.slice(0, -1);
  const seen = new Set(before.flat());
  const fewest = Math.min(...before.map((keys) => keys.length));
  return last.length > 0 && last.length >= fewest && last.every((key) => seen.has(key));
}

// A rework the session or the human settled (a question settled as rework under that title): their answer, never refused.
const settledRework = (unit, title) => typeof title === "string" && title !== "" && listed(unit?.questions).some((q) => q.settled === "rework" && q.rework === taskTitle(title));

// Opening a task born of a review once its row ended (its last review brought nothing new) is refused: that review's
// findings are open notes for the human. A rework somebody settled always opens.
export const reworkRefused = (unit, fromReview, title = "") => fromReview === true && !settledRework(unit, title) && repeatsRow(rowTries(unit));

// The run open now (unit.openedFromReview, set at pb run open) ends its row when what its review leaves now (items, the
// questions G:task-end would set aside for task) brought nothing new, so G:task-end turns those findings into open notes
// instead of questions that could open the same rework again.
export const followUpAtCap = (unit, items = [], task = "") => unit?.openedFromReview === true && repeatsRow([...rowTries(unit), listed(items).flatMap((item) => itemKeys(item, taskTitle(task)))]);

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
  return `this task would be a rework opened from a review, and the last review in its row left only findings a rework before it already had: the same rework again brings nothing new. ${left} for the human, who can ask for another rework there. Nothing was opened: open the publish run with ${publish}`;
};
