// The unit's "questions for you": the doubts a gate passed by the auto policy deferred instead of stopping the run. They
// live in run/unit.json, so they outlive the task and the run that raised them, and G:publish asks them all at once before
// the unit's pull request goes out. Only the queue's questions are asked, answered or settled here (human-queue.mjs). Pure.
import { kindOf } from "./human-queue.mjs";

// A task's title: the first line of its plan text, without bold markers. The ledger keeps the task's whole text, and a
// question names its task by title only; an old record with the whole text reads the same way.
export const taskTitle = (task) => String(task ?? "").trim().split("\n")[0].replace(/\*\*/g, "").trim();

// A doubt's suggested answers, as the dialog offers them: at most OPTIONS_KEPT, each one short line.
export const OPTIONS_KEPT = 3;
const OPTION_MAX = 60;
export function suggestedAnswers(options) {
  if (!Array.isArray(options)) return [];
  return options
    .filter((option) => typeof option === "string")
    .map((option) => option.replace(/\s+/g, " ").trim())
    .filter((option) => option !== "")
    .map((option) => (option.length <= OPTION_MAX ? option : `${option.slice(0, OPTION_MAX - 1).trimEnd()}…`))
    .slice(0, OPTIONS_KEPT);
}

// How alike two doubts' words must be to count as the same doubt: the share of their words they have in common, of all
// the words either uses.
export const SAME_DOUBT = 0.5;
const wordsOf = (text) => new Set(String(text).toLowerCase().match(/[a-z0-9_]+/g) ?? []);
function alike(a, b) {
  const one = wordsOf(a);
  const two = wordsOf(b);
  const shared = [...one].filter((word) => two.has(word)).length;
  const all = one.size + two.size - shared;
  return all > 0 && shared / all >= SAME_DOUBT;
}

// The code a doubt names: backticked spans, and words shaped like code (with - _ . / inside, camelCase, or ALL CAPS):
// file paths, test names, keys and functions. A doubt asked again in other words still names the same code.
export function identifiersOf(text) {
  const found = new Set();
  for (const [, span] of String(text).matchAll(/`([^`]+)`/g)) found.add(span.toLowerCase());
  for (const raw of String(text).split(/[\s,;:()"“”?!]+/)) {
    const word = raw.replace(/^[^A-Za-z0-9_]+|[^A-Za-z0-9_]+$/g, "");
    if (/[a-z0-9][-_./][a-z0-9]/i.test(word) || /[a-z][A-Z]/.test(word) || /^[A-Z][A-Z0-9_]{2,}$/.test(word)) found.add(word.toLowerCase());
  }
  return found;
}

// How many identifiers two doubts must share to be the same doubt asked again.
export const SAME_CODE = 2;
const sharedCode = (a, b) => {
  const two = identifiersOf(b);
  return [...identifiersOf(a)].filter((id) => two.has(id)).length;
};

// The open questions a new doubt may repeat, each with its number: raised at the same gate in the same task (whatever
// the step), naming at least SAME_CODE of the same identifiers, or in nearly the same words.
export function repeatCandidates(record, { gate, task, ambiguity }) {
  const title = taskTitle(task);
  return listed(record)
    .map((q, i) => ({ ...q, n: i + 1 }))
    .filter((q) => isOpen(q) && q.gate === gate && q.task === title && (sharedCode(q.ambiguity, ambiguity) >= SAME_CODE || alike(q.ambiguity, ambiguity)));
}

// How many of a repeat's own wordings a question keeps as notes; past that only asked counts.
export const NOTES_KEPT = 5;

// The question once a doubt repeated it: asked once more, with the repeat's own words kept as a note (step first).
export function askedAgain(question, { step, ambiguity }) {
  const notes = Array.isArray(question.notes) ? question.notes : [];
  const note = [step, ambiguity].filter(Boolean).join(": ");
  return { ...question, asked: (question.asked ?? 1) + 1, notes: notes.length < NOTES_KEPT ? [...notes, note] : notes };
}

const repeatOf = (questions, question) => (repeatCandidates({ questions }, question)[0]?.n ?? 0) - 1;

// The unit with the gate's deferred doubts added, each with the gate and the task that raised it. A doubt that repeats an
// open question joins it instead: the question counts how often it was asked. Every question is kept in full: a question
// that exists only as a count can be neither shown nor answered, so none is ever only counted.
// A doubt with an autoAnswer is one pb answers itself (a problem that can lose work, reworked once at once): it is kept
// answered by pb, so the next task boundary settles it as rework, and it never joins an open question. A distinct doubt
// (each review finding a gate queues is its own problem) never joins another either, though they name the same code.
export function addQuestions(unit, { gate, task, doubts }, { joinRepeats = true, at: answeredAt = new Date().toISOString() } = {}) {
  let kept = Array.isArray(unit.questions) ? unit.questions : [];
  const added = [];
  for (const { step, ambiguity, options, act, autoAnswer, distinct } of doubts) {
    const suggested = suggestedAnswers(options);
    const answered = typeof autoAnswer === "string" ? { answer: autoAnswer, answeredBy: "pb", answeredAt } : {};
    const question = { gate, task: taskTitle(task), step, ambiguity, ...(suggested.length > 0 ? { options: suggested } : {}), ...(act === undefined ? {} : { act }), ...answered };
    const at = joinRepeats && answered.answer === undefined && distinct !== true ? repeatOf([...kept, ...added], question) : -1;
    if (at === -1) added.push(question);
    else if (at < kept.length) kept = kept.map((q, i) => (i === at ? askedAgain(q, question) : q));
    else added[at - kept.length] = askedAgain(added[at - kept.length], question);
  }
  return { ...unit, questions: [...kept, ...added] };
}

const same = (a, b) => String(a ?? "").trim() === String(b ?? "").trim();

// A question holds a doubt when the doubt is its text, or one of the repeats joined to it (a note is "step: ambiguity").
export const holdsDoubt = (question, ambiguity) => same(question.ambiguity, ambiguity) || (Array.isArray(question.notes) && question.notes.some((note) => String(note).trim().endsWith(String(ambiguity).trim())));

const listed = (unit) => (Array.isArray(unit?.questions) ? unit.questions : []);
const isAnswered = (question) => typeof question.answer === "string";
const isOpen = (entry) => kindOf(entry) === "question" && !isAnswered(entry);
// Entry n of another kind takes no answer and is never settled.
const refuseOtherKind = (entry, n) => {
  if (entry !== undefined && kindOf(entry) !== "question") throw new QuestionRefused(`item ${n} is ${kindOf(entry) === "note" ? "an open note: read at publish, never answered or settled" : "a config change: the human applies or refuses it with its own line"}`);
};

// The questions still open on a unit, those not yet answered, and how many. Only questions the unit lists count.
export function openQuestions(unit) {
  const kept = listed(unit).filter(isOpen);
  return { kept, count: kept.length };
}

// The unit once a task ended with its full suite passing: that task's open questions are marked probably settled, since
// the work they doubted is done and green. Nothing is answered: the human still closes them, all at once if they agree.
export function markLikelySettled(unit, task) {
  const title = taskTitle(task);
  return { ...unit, questions: listed(unit).map((q) => (isOpen(q) && q.task === title ? { ...q, likelySettled: true } : q)) };
}

export const SETTLED_ANSWER = "Settled: the task that raised it ended with its full suite passing.";

// An answer the human gave: pb's own answers and the human's close of probably-settled questions decide nothing.
export const isHumanAnswer = (q) => isAnswered(q) && q.answeredBy !== "pb" && q.answer !== SETTLED_ANSWER;

// The open questions marked probably settled, each with its number as /pb-questions shows it.
export const likelySettledQuestions = (unit) => listed(unit).map((q, i) => ({ ...q, n: i + 1 })).filter((q) => !isAnswered(q) && q.likelySettled === true);

// The human agreed the probably-settled questions are settled: each is answered and kept, so the session has nothing to
// settle for them. Returns the unit and how many closed.
export function closeLikelySettled(unit, at) {
  const closing = new Set(likelySettledQuestions(unit).map(({ n }) => n - 1));
  const questions = listed(unit).map((q, i) => (closing.has(i) ? { ...q, answer: SETTLED_ANSWER, answeredAt: at, settled: "keep" } : q));
  return { unit: { ...unit, questions }, closed: closing.size };
}

// The open questions G:publish asks: a question about the plan (gate "plan", carried from between units) is not about
// this unit's work, so it never holds its pull request.
export function publishQuestions(unit) {
  return openQuestions(unit).kept.filter(({ gate }) => gate !== "plan");
}

export function publishQuestionCount(unit) {
  return publishQuestions(unit).length;
}

// The unit with the human's answer on its question number n (1-based, as /pb-questions shows them). The question stays on the
// list, so G:publish can show it as handled. Throws a QuestionRefused when there is no such question or no answer.
export function answerQuestion(unit, n, text, at) {
  const questions = listed(unit);
  const answer = String(text ?? "").trim();
  if (!Number.isInteger(n) || n < 1 || n > questions.length) throw new QuestionRefused(`there is no question ${n} for you: ${questions.length === 0 ? "none is open" : `they are numbered 1 to ${questions.length}`}`);
  refuseOtherKind(questions[n - 1], n);
  if (answer === "") throw new QuestionRefused("the answer is empty");
  return { ...unit, questions: questions.map((question, i) => (i === n - 1 ? { ...question, answer, answeredAt: at } : question)) };
}

// The questions G:publish lists as answered: only the unit's own. A question about the plan (gate "plan") was raised
// between units, often about another unit's pull request, and a unit carries it in when it opens: it is never this unit's
// (live, 2026-12-16: T8a's publish question listed three answered "Rework from PR 159" items).
export const handledQuestions = (unit) => listed(unit)
  .filter((question) => isAnswered(question) && question.gate !== "plan")
  .map(({ task, ambiguity, answer, answeredBy }) => ({ task, ambiguity, answer, ...(answeredBy === "pb" ? { answeredBy } : {}) }));

// The questions the human answered that the session has not settled yet, each with its number: at the next task boundary
// the session settles each as rework (the answer changes work already done) or keep (it only guides what comes next).
export const answeredQuestions = (unit) => listed(unit).map((question, i) => ({ ...question, n: i + 1 })).filter((question) => isAnswered(question) && question.settled === undefined);

// The one rule at every gate: what the human's answer asks pb to do ({ does: "rework" | "run", ... }), or null when it only
// guides. Picking the option a question offers with an act (its `act`, in data) asks for that act; words that say Rework
// ask for a rework. Settling carries it out whatever verb the session gives, so an answer that asks is never kept only.
export function answerAct({ answer, act } = {}) {
  const said = String(answer ?? "").trim().toLowerCase();
  if (act !== undefined && said.startsWith(String(act.answer).toLowerCase())) return act;
  return /^rework\b/.test(said) ? { does: "rework" } : null;
}

// The unit with answered question n settled: "keep", "run" (its checks run before the pull request), or "rework" with the
// title of the task the rework runs as.
export function settleQuestion(unit, n, how, reworkTitle) {
  const question = listed(unit)[n - 1];
  refuseOtherKind(question, n);
  if (question === undefined || !isAnswered(question)) throw new QuestionRefused(`question ${n} has no answer to settle`);
  if (question.settled !== undefined) throw new QuestionRefused(`question ${n} is already settled as ${question.settled}`);
  const settled = how === "rework" ? { settled: "rework", rework: reworkTitle } : { settled: how };
  return { ...unit, questions: listed(unit).map((q, i) => (i === n - 1 ? { ...q, ...settled } : q)) };
}

const TITLE_MAX = 100;

export const reworkCount = (unit) => listed(unit).filter(({ settled }) => settled === "rework").length;

// Plan text as one line: no line breaks and no bold markers, so it cannot break the plan's markup.
const flat = (text) => String(text).replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
// What a task pb writes says of the full suite: pb runs it, lint and format at the task's end, so it is never a
// criterion a test checks (shared-node/final-checks.mjs enforces it).
export const FINAL_CHECK_CRITERION = "The full suite, lint and format pass: a final check pb runs itself at the task's end, not a test case to write.";

const cut = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

// The task rework number k of the unit runs as: its title, its body (context) and the markdown pb inserts into the plan.
export function reworkTask(unitName, k, { task, ambiguity, answer }) {
  const title = cut(`Rework ${k} in ${flat(unitName)}: ${flat(ambiguity)}`, TITLE_MAX);
  const context = ["**Goal:** Change the work already done so it follows the human's answer to a question set aside for them.", `**The question (from ${taskTitle(task)}):** ${flat(ambiguity)}`, `**The human's answer:** ${flat(answer)}`, `**Acceptance criteria:**\n- The work already done follows the answer.\n- ${FINAL_CHECK_CRITERION}`].join("\n\n");
  return { title, context, text: `- [ ] **${title}**\n\n${context.replace(/^(?=.)/gm, "  ")}\n` };
}

// The unit's settled rework no task has run yet, as a run's task, or null: with no plan, its own next step, as a Mend is.
export function pendingRework(unit) {
  const done = new Set((unit.tasks ?? []).map(({ title }) => String(title ?? "").split("\n\n")[0]));
  const question = listed(unit).find(({ settled, rework }) => settled === "rework" && !done.has(rework));
  return question === undefined ? null : { description: question.rework, context: reworkTask("", 0, question).context };
}

// The settle verb an answer that asks pb to act names (rework or run), or null when the session judges it.
export const settleVerb = (question) => answerAct(question)?.does ?? null;

// The checks the human asked pb to run before the pull request that have not run yet, each with its question's number.
// ran(n): whether pb already ran the checks of question n (final-check-results.mjs ranQuestion).
export const pendingChecks = (unit, ran) => listed(unit).flatMap((q, i) => (q.settled === "run" && !ran(i + 1) ? (q.act?.checks ?? []).map((check) => ({ ...check, question: i + 1 })) : []));

export class QuestionRefused extends Error {}
