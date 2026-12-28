// The one check every path that writes a pb task runs first: one answer makes one rework task, and one merge one Mend,
// ever. A task already there for the same answer or merge, open or done, is that answer's or merge's task, and no other is
// added (live, 2026-12-26, T9b: the human's one rework answer ran as Rework 3, from pb unit rework --onto, and Rework 4,
// from pb question settle, and the merge 6acbc13 as Mend 3 and Mend 4; pb ran each copy in full). Pure.

export const RESTORE = /^Restore the base's work the merge ([0-9a-f]{7,40}) dropped$/;
export const CONFLICT_MEND = /^Mend \d+ in .+: resolve the conflicts the merge of \S+ left at ([0-9a-f]{7,40})$/;
const QUESTION_LINE = /^\s*\*\*The question \(from .*?\):\*\* (.*)$/m;
// Whoever answered (questions.mjs answerer).
const ANSWER_LINE = /^\s*\*\*(?:The human's answer|pb's answer under auto):\*\* (.*)$/m;
// What pb unit rework --onto writes after the human's words (cli/pb.mjs reworkAnswer): the restack's outcome, not the answer.
const RESTACK_TAIL = /\.\s*(?:Merging .+'s branch into the unit conflicted in .+|The unit could not be moved onto .+)$/s;

const titleOf = (text) => String(text ?? "").split("\n\n")[0];
const words = (text) => String(text ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
const plain = (text) => words(text).toLowerCase().replace(/[.\s]+$/, "");

// The same question answered the same way: its words and the human's own words in the answer.
const keyOf = (ambiguity, answer) => `${plain(ambiguity)}\n${plain(words(answer).replace(RESTACK_TAIL, ""))}`;

function reworkFor({ tasks, questions }, { ambiguity, answer }) {
  const key = keyOf(ambiguity, answer);
  const settled = questions.find((each) => each.settled === "rework" && typeof each.rework === "string" && each.rework !== "" && keyOf(each.ambiguity, each.answer) === key);
  if (settled !== undefined) return settled.rework;
  const planned = tasks.find(({ body }) => {
    const asked = QUESTION_LINE.exec(String(body ?? ""));
    const said = ANSWER_LINE.exec(String(body ?? ""));
    return asked !== null && said !== null && keyOf(asked[1], said[1]) === key;
  });
  return planned === undefined ? null : titleOf(planned.title);
}

// The task whose title names the merge by the pattern, or null.
function namingMerge(tasks, pattern, { sha }) {
  const found = tasks.find(({ title }) => {
    const named = pattern.exec(titleOf(title));
    return named !== null && String(sha).startsWith(named[1]);
  });
  return found === undefined ? null : titleOf(found.title);
}

// The title of the task already there for `want`, or null. tasks: the unit's tasks pb knows, open or done ({ title, body? },
// a plan's or the unit's record's); questions: the unit's questions, whose settled reworks name their task. want is
// { question } (an answered question to settle as rework), { merge } (a merge whose conflicts a Mend resolves) or
// { restore } (a merge that dropped the base's work, which one task brings back: once it ran, a merge still dropped is the
// human's, never the same task again; live, 2026-12-26, pb gap 16).
export function existingTaskFor({ tasks = [], questions = [] } = {}, want = {}) {
  if (want.merge !== undefined) return namingMerge(tasks, CONFLICT_MEND, want.merge);
  if (want.restore !== undefined) return namingMerge(tasks, RESTORE, want.restore);
  if (want.question !== undefined) return reworkFor({ tasks, questions }, want.question);
  return null;
}
