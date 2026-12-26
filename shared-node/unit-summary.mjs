// The unit record told short, for the pull request's lenses: what each task's run recorded (its report summary, gates,
// blocking findings, lessons, full suite), the open questions and the accepted findings, with no commit list, lens
// tallies or spend. Whatever the unit's length it stays under UNIT_SUMMARY_MAX_BYTES: long text is cut, long lists are
// cut, and the oldest tasks give way first, counted in tasksNotShown, so a lens of a 40-task unit reads a few pages, not
// the whole record (live, unit 002). Pure, with no imports.

export const UNIT_SUMMARY_MAX_BYTES = 24000;
// The longest text kept of any one field, and the most entries kept of any one list.
const TEXT_MAX = 200;
const LIST_MAX = 3;
const NOTES_MAX = 10;

const cut = (text) => (typeof text === "string" && text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text);
const cutList = (list, max = LIST_MAX) => (Array.isArray(list) ? list.slice(0, max).map((one) => (typeof one === "string" ? cut(one) : one)) : list);
// The named fields of an object that are there, each cut.
const picked = (from, fields) => Object.fromEntries(fields.filter((field) => from?.[field] !== undefined).map((field) => [field, typeof from[field] === "string" ? cut(from[field]) : from[field]]));
const listOf = (value) => (Array.isArray(value) ? value : []);
// UTF-8 bytes, counted by hand: this file may be inlined into a workflow, where Node's Buffer is not there.
const bytesOf = (value) => {
  let n = 0;
  for (const ch of JSON.stringify(value)) {
    const cp = ch.codePointAt(0);
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
};

const taskOf = (task) => ({
  ...picked(task, ["title", "taskType", "gateSources", "reportSummary"]),
  ...(task?.blocking === undefined ? {} : { blocking: cutList(task.blocking) }),
  ...(task?.lessons === undefined ? {} : { lessons: cutList(task.lessons) }),
  ...(task?.fullSuite === undefined ? {} : { fullSuite: picked(task.fullSuite, ["passed", "head"]) }),
});

export function unitSummary(unit) {
  const tasks = listOf(unit?.tasks).map(taskOf);
  // A question a later commit closed (questions.mjs rejudgeQuestions) is no doubt for the pull request to raise.
  const questions = listOf(unit?.questions).filter((one) => typeof one?.fixedAt !== "string");
  const accepted = listOf(unit?.acceptedFindings);
  const summaryOf = (shown) => ({
    ...picked(unit, ["unit", "branch", "base"]),
    commits: listOf(unit?.commits).length,
    tasksNotShown: tasks.length - shown.length,
    tasks: shown,
    questions: questions.slice(0, NOTES_MAX).map((one) => picked(one, ["task", "ambiguity", "likelySettled"])),
    questionsNotShown: Math.max(0, questions.length - NOTES_MAX),
    acceptedFindings: accepted.slice(0, NOTES_MAX).map((one) => picked(one, ["task", "finding", "note"])),
    acceptedFindingsNotShown: Math.max(0, accepted.length - NOTES_MAX),
  });
  // The latest tasks are kept: the oldest give way until the summary fits.
  let from = 0;
  while (from < tasks.length && bytesOf(summaryOf(tasks.slice(from))) > UNIT_SUMMARY_MAX_BYTES) from += 1;
  return summaryOf(tasks.slice(from));
}
