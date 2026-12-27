// The unit's questions: the doubts a run raised, each decided by pb at once so the run never waits (addQuestions). They
// live in run/unit.json, so they outlive the task and the run that raised them, and G:publish lists them for the human's
// end review before the unit's pull request goes out. Only the queue's questions are answered or settled here
// (human-queue.mjs). Pure.
import { kindOf } from "./human-queue.mjs";
import { dependencyAnswer } from "./stack.mjs";
import { pbTypeLine } from "./stated-type.mjs";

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

// pb decides every question a run raises (ARCHITECTURE.md, "Plan to PRs unattended"): the run never waits on the human.
// Its answer is the one pb was handed (autoAnswer: the session's recommendation, a problem pb reworks itself), else the
// first option the question offers (the recommended one), else to go on as the task says. A doubt about another unit's
// work that is not on this branch is answered from the plan's graph and the branches instead (stack.mjs dependencyAnswer,
// passed as dependency): going on as the task says there would break what the task needs. Work under the unit only
// answers a doubt that offers no option of its own. Each is kept answered by pb, and the human reviews it
// at the end, where answering it again reverses it.
export const GO_ON_ANSWER = "Go on as the task says";
const firstOption = (options) => (Array.isArray(options) ? options.find((option) => typeof option === "string" && option.trim() !== "") : undefined);
// Before any of those, the human's own earlier decision that covers the doubt (humanDecisionFor): pb follows it (human).
export const pbAnswer = ({ autoAnswer, options, dependency = null, human = null }) => (human !== null ? followedAnswer(human) : typeof autoAnswer === "string" ? autoAnswer : dependency ?? firstOption(options) ?? GO_ON_ANSWER);

// ---------- the human's earlier decisions come first ----------

// Live (an older pb): in auto mode pb answered a doubt against a decision the human had given earlier in the same plan
// (whether a kind of file may be edited in place). Every decision of the human's on record, { source, said, answer }:
// source "question" (a question of this unit the human answered), "plan" (a "The human decided" line in the plan's text),
// "guidance" (human-guidance.json); said is what was asked or the guidance itself. A doubt one of them covers is answered
// by it; only a doubt none covers is decided freshly.
const FOLLOW = "Follow the human's earlier decision";
const followedAnswer = ({ answer }) => `${FOLLOW}: ${String(answer).trim()}`;

// Words that carry no topic, so two doubts about different things never match on them.
const STOPWORDS = new Set("the a an and or but if then than that this these those there their them they it its is are was were be been being to of in on at by for from with as into onto over under about may might can could should would will shall must do does did done not no nor yes pb we you your our has have had any all each every some such what which who whom whose when where why how here now just only also very more most other same so too own out up down off again once let lets need needs".split(" "));
// A crude stem, so "files", "file", "generated" and "generate" read as the same words.
const unSuffix = (word, end) => (word.endsWith(end) && word.length - end.length >= 3 ? word.slice(0, -end.length) : word);
const stem = (word) => unSuffix(unSuffix(unSuffix(unSuffix(word, "ing"), "ed"), "s"), "e");
const topicWords = (text) => new Set(String(text ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 3 && !STOPWORDS.has(word)).map(stem));

// How closely two texts share their topic: the Dice coefficient of their topic words, 0 under three shared words.
const MIN_SHARED = 3;
const MIN_LIKENESS = 0.45;
function likeness(a, b) {
  const [wa, wb] = [topicWords(a), topicWords(b)];
  const shared = [...wa].filter((word) => wb.has(word)).length;
  return shared < MIN_SHARED ? 0 : (2 * shared) / (wa.size + wb.size);
}

// The human's decision on record that covers the doubt: the closest one by topic, or null when none is close enough.
export function humanDecisionFor(ambiguity, record) {
  let best = null;
  let bestScore = MIN_LIKENESS;
  for (const decision of Array.isArray(record) ? record : []) {
    if (typeof decision?.answer !== "string" || decision.answer.trim() === "") continue;
    const score = likeness(ambiguity, decision.said);
    if (score >= bestScore) [best, bestScore] = [decision, score];
  }
  return best;
}

// The human's decisions a unit's own questions hold.
export const humanDecisionsOf = (unit) => listed(unit).filter((q) => isHumanAnswer(q) && kindOf(q) === "question").map((q) => ({ source: "question", said: q.ambiguity, answer: q.answer }));

// The graph's answer, with the act it asks for (a restack onto the unit whose branch has the work), or null.
const graphAnswer = (ambiguity, unit, suggested) => {
  const found = dependencyAnswer(ambiguity, unit);
  return found === null || (found.under && suggested.length > 0) ? null : found;
};

// The unit with the doubts added, each with the gate and the task that raised it, decided by pb (pbAnswer). An answer that
// asks pb to act (answerAct: a rework) is settled at the next task boundary; any other is kept at once: it only guides.
// human: the human's decisions on record beyond the unit's own questions (the plan's, guidance), which come first.
// detector: the key of the detector whose task raised them while it fired (detector-born.mjs), carried on each one.
export function addQuestions(unit, { gate, task, doubts, detector = null }, { at: answeredAt = new Date().toISOString(), human: record = [] } = {}) {
  const onRecord = [...humanDecisionsOf(unit), ...record];
  const added = doubts.map(({ step, ambiguity, options, act, keep, autoAnswer, places, findings, structureFindings }) => {
    const human = humanDecisionFor(ambiguity, onRecord);
    const suggested = suggestedAnswers(options);
    // Its places, so the end judges it again against HEAD, and its findings, one line each, for the human, with those
    // declared structure (reworkParts) and the option declared to change nothing (keep, decisionBehaviour).
    const named = Array.isArray(findings) ? findings.filter((finding) => typeof finding === "string" && finding.trim() !== "") : [];
    const structure = Array.isArray(structureFindings) ? named.filter((finding) => structureFindings.includes(finding)) : [];
    const where = { ...(Array.isArray(places) && places.length > 0 ? { places } : {}), ...(named.length > 0 ? { findings: named } : {}), ...(structure.length > 0 ? { structureFindings: structure } : {}), ...(typeof keep === "string" && keep !== "" ? { keep } : {}) };
    const graph = graphAnswer(ambiguity, unit, suggested);
    // A restack the graph asks for goes with its answer, unless the doubt brought an act or an answer of its own.
    // A followed decision of the human's only guides: it brings no act of pb's own.
    const acts = human !== null ? undefined : act ?? (typeof autoAnswer === "string" ? undefined : graph?.act);
    const question = { gate, task: taskTitle(task), step, ambiguity, ...(suggested.length > 0 ? { options: suggested } : {}), ...(acts === undefined ? {} : { act: acts }), ...where, answer: pbAnswer({ autoAnswer, options, dependency: graph?.answer ?? null, human }), answeredBy: "pb", answeredAt, ...(human === null ? {} : { followed: human }), ...(detector === null ? {} : { detector }) };
    return answerAct(question) === null ? { ...question, settled: "keep" } : question;
  });
  return { ...unit, questions: [...listed(unit), ...added] };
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

export const FIXED_LATER_ANSWER = "Settled: a later commit changed the code it points at, and the full suite is green on HEAD.";

// A question still waiting to be settled (open, or answered by pb and not settled yet) whose every place (a review
// finding's { where, since }, shared-node/stale-findings.mjs) a later commit fixed: judge(place) says so. Such a question
// is answered by pb as fixed and kept, so it never becomes a rework and G:publish never asks it. The human's own answer
// and a settled one are never touched. Returns the unit and how many closed. Pure.
export function rejudgeQuestions(unit, judge, { head = null, at = new Date().toISOString() } = {}) {
  let closed = 0;
  const waiting = (q) => kindOf(q) === "question" && q.settled === undefined && (!isAnswered(q) || q.answeredBy === "pb");
  const questions = listed(unit).map((q) => {
    if (!waiting(q) || !Array.isArray(q.places) || q.places.length === 0 || !q.places.every((place) => judge(place) === true)) return q;
    closed += 1;
    const { likelySettled: _likely, ...rest } = q;
    return { ...rest, answer: FIXED_LATER_ANSWER, answeredBy: "pb", answeredAt: at, settled: "keep", ...(typeof head === "string" ? { fixedAt: head } : {}) };
  });
  return { unit: closed === 0 ? unit : { ...unit, questions }, closed };
}

// The open questions G:publish asks: a question about the plan (gate "plan", carried from between units) is not about
// this unit's work, so it never holds its pull request.
export function publishQuestions(unit) {
  return openQuestions(unit).kept.filter(({ gate }) => gate !== "plan");
}

export function publishQuestionCount(unit) {
  return publishQuestions(unit).length;
}

// The unit with the human's answer on its question number n (1-based, as /pb-questions shows them). An answer pb decided is
// reversed by it: the human's words replace pb's, and the next task boundary settles them afresh. The question stays on the
// list, so G:publish can show it as handled. Throws a QuestionRefused when there is no such question or no answer.
export function answerQuestion(unit, n, text, at) {
  const questions = listed(unit);
  const answer = String(text ?? "").trim();
  if (!Number.isInteger(n) || n < 1 || n > questions.length) throw new QuestionRefused(`there is no question ${n} for you: ${questions.length === 0 ? "none is open" : `they are numbered 1 to ${questions.length}`}`);
  refuseOtherKind(questions[n - 1], n);
  if (answer === "") throw new QuestionRefused("the answer is empty");
  const humans = ({ answeredBy: _pb, settled: _settled, rework: _rework, takenAt: _taken, ...question }) => ({ ...question, answer, answeredAt: at });
  return { ...unit, questions: questions.map((question, i) => (i === n - 1 ? humans(question) : question)) };
}

// What pb decided for the human in the unit, for the end review: its answers to the unit's own questions.
export const pbDecisions = (unit) => handledQuestions(unit).filter(({ answeredBy }) => answeredBy === "pb");

// The questions G:publish lists as answered: only the unit's own. A question about the plan (gate "plan") was raised
// between units, often about another unit's pull request, and a unit carries it in when it opens: it is never this unit's
// (live, 2026-12-16: T8a's publish question listed three answered "Rework from PR 159" items).
export const handledQuestions = (unit) => listed(unit)
  .filter((question) => isAnswered(question) && question.gate !== "plan")
  .map(({ task, ambiguity, answer, answeredBy }) => ({ task, ambiguity, answer, ...(answeredBy === "pb" ? { answeredBy } : {}) }));

// The questions the human answered that the session has not settled yet, each with its number: at the next task boundary
// the session settles each as rework (the answer changes work already done) or keep (it only guides what comes next).
export const answeredQuestions = (unit) => listed(unit).map((question, i) => ({ ...question, n: i + 1 })).filter((question) => isAnswered(question) && question.settled === undefined);

// The offered option a typed answer names, or null: an answer equal to an option's label, or to the label's words before
// its first colon (trimmed, any case), is that option, with the kind it declares (keep, act). Free text that names no
// option is an instruction of its own. No word lists: only what the question offered.
const folded = (text) => String(text ?? "").replace(/\s+/g, " ").trim().replace(/\.$/, "").toLowerCase();
export function chosenOption({ answer, options } = {}) {
  const said = folded(answer);
  if (said === "" || !Array.isArray(options)) return null;
  return options.find((option) => typeof option === "string" && [option, option.split(":")[0]].some((label) => folded(label) === said)) ?? null;
}

// The one rule at every gate: what the human's answer asks pb to do ({ does: "rework" | "run" | "restack", ... }), or null when it only
// guides. Picking the option a question offers with an act (its `act`, in data) asks for that act; words that say Rework
// ask for a rework. Settling the human's answer carries it out whatever verb the session gives, so their answer that asks is
// never kept only; pb's own answer only proposes, and the session's verb wins over it (unit-files.mjs settleVerbOf).
export function answerAct({ answer, act, options } = {}) {
  const said = String(answer ?? "").trim().toLowerCase();
  if (act !== undefined && (said.startsWith(String(act.answer).toLowerCase()) || chosenOption({ answer, options }) === act.answer)) return act;
  return /^rework\b/.test(said) ? { does: "rework" } : null;
}

// Whether a settled question can be settled again as `how`: pb's decisions are reversible, the human's are final. A question
// pb answered and kept (on its own, or as fixed by a later commit) is reopened by a rework; a rework already settled, or
// anything the human answered, stays as it is.
const reopens = (question, how) => question.settled === "keep" && how === "rework" && question.answeredBy === "pb";

// The unit with answered question n settled: "keep", "run" (an older pb's answer to run final checks), or "rework" with the
// title of the task the rework runs as.
export function settleQuestion(unit, n, how, reworkTitle) {
  const question = listed(unit)[n - 1];
  refuseOtherKind(question, n);
  if (question === undefined || !isAnswered(question)) throw new QuestionRefused(`question ${n} has no answer to settle`);
  if (question.settled !== undefined && !reopens(question, how)) throw new QuestionRefused(`question ${n} is already settled as ${question.settled}${isHumanAnswer(question) ? ": the human's answer is final" : ""}`);
  const settled = how === "rework" ? { settled: "rework", rework: reworkTitle } : { settled: how };
  return { ...unit, questions: listed(unit).map((q, i) => (i === n - 1 ? { ...q, ...settled } : q)) };
}

const TITLE_MAX = 100;


// Plan text as one line: no line breaks and no bold markers, so it cannot break the plan's markup.
const flat = (text) => String(text).replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
// What a task pb writes says of the full suite: pb runs it, lint and format at the task's end, so it is never a
// criterion a test checks (shared-node/final-checks.mjs enforces it).
export const FINAL_CHECK_CRITERION = "The full suite, lint and format pass: a final check pb runs itself at the task's end, not a test case to write.";

const cut = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

// ---------- each rework item on the route that can do it ----------
// Live: a rework listed behaviour fixes beside renames, doc comments and duplicate tests, ran as one bug fix, and the
// structural items went back to the build three times, which only adds tests. A rework whose findings hold both kinds
// runs as two tasks: the behaviour items as a bug fix (the build, test first), then the structural items as a refactoring
// (refactor-code and refactor-tests, no failing test first). Each states its type, so intake routes it, and each one's
// done condition is its own items, so its review and its end check only what its route can do. An item is structure only
// when its finding declared so (structureFindings, from a lens finding's changes or a step's new_structure): pb never tells
// a kind from wording, and an item nobody declared is behaviour, the route that writes a failing test first.
// Returns [{ kind: "behaviour" | "structure" | null, items }]: one part of kind null when nothing is structure (the task
// as it always was), one structure part when everything is.
export function reworkParts({ findings, structureFindings } = {}) {
  const listedItems = (Array.isArray(findings) ? findings : []).filter((item) => typeof item === "string" && item.trim() !== "");
  const declared = new Set(Array.isArray(structureFindings) ? structureFindings : []);
  const [behaviour, structure] = [listedItems.filter((item) => !declared.has(item)), listedItems.filter((item) => declared.has(item))];
  if (structure.length === 0) return [{ kind: null, items: behaviour }];
  return behaviour.length === 0 ? [{ kind: "structure", items: structure }] : [{ kind: "behaviour", items: behaviour }, { kind: "structure", items: structure }];
}

const PARTS = {
  behaviour: {
    heading: "This task's items (behaviour: each is fixed with a failing test first)",
    left: "the items that change only structure (names, comments, docs, the tests' own shape), which it does on the refactor route with no failing test first. Leave them to it",
    type: pbTypeLine("bug_fix", "each of its items changes behaviour, fixed test first"),
    criterion: "Each of this task's items above follows the answer.",
  },
  structure: {
    heading: "This task's items (structure: names, comments, docs and the tests' own shape; no behaviour changes, so no failing test first)",
    left: "the items that change behaviour, which the build fixes test first. Leave them to it",
    type: pbTypeLine("refactoring", "each of its items changes structure, not behaviour"),
    criterion: "Each of this task's items above follows the answer, and no behaviour changes.",
  },
};

// The task rework number k of the unit runs as: its title, its body (context) and the markdown pb inserts into the plan.
// part: the items this task does (reworkParts), and other: the title of the task that does the rest, when it is split.
export function reworkTask(unitName, k, { task, ambiguity, answer }, { part = { kind: null }, other = null } = {}) {
  const title = cut(`Rework ${k} in ${flat(unitName)}: ${flat(ambiguity)}`, TITLE_MAX);
  const own = PARTS[part.kind];
  const goal = ["**Goal:** Change the work already done so it follows the human's answer to a question set aside for them.", `**The question (from ${taskTitle(task)}):** ${flat(ambiguity)}`, `**The human's answer:** ${flat(answer)}`];
  const split = own === undefined ? [] : [`**${own.heading}:**\n${part.items.map((item) => `- ${flat(item)}`).join("\n")}`, ...(other === null ? [] : [`**Left to ${flat(other)}:** ${own.left}.`]), own.type];
  const criterion = own === undefined ? "The work already done follows the answer." : own.criterion;
  const context = [...goal, ...split, `**Acceptance criteria:**\n- ${criterion}\n- ${FINAL_CHECK_CRITERION}`].join("\n\n");
  return { title, context, text: `- [ ] **${title}**\n\n${context.replace(/^(?=.)/gm, "  ")}\n` };
}

// The titles a settled rework runs as: its task, and the task that does its structural items when it was split.
export const reworkTitles = (question) => [question.rework, question.reworkAlso].filter((title) => typeof title === "string" && title !== "");

// The unit's settled rework no task has run yet, as a run's task, or null: with no plan, its own next step, as a Mend is.
// A split rework runs its tasks in turn. live(question): whether the question it was settled from still stands
// (detector-born.mjs: a detector that no longer fires leaves nothing to rework).
export function pendingRework(unit, { live = () => true } = {}) {
  const done = new Set((unit.tasks ?? []).map(({ title }) => String(title ?? "").split("\n\n")[0]));
  const question = listed(unit).find((each) => each.settled === "rework" && reworkTitles(each).some((title) => !done.has(title)) && live(each));
  if (question === undefined) return null;
  const titles = reworkTitles(question);
  const parts = reworkParts(question);
  const at = titles.findIndex((title) => !done.has(title));
  const part = titles.length === parts.length ? parts[at] : { kind: null };
  const other = titles.length === 2 ? titles[1 - at] : null;
  return { description: titles[at], context: reworkTask("", 0, question, { part, other }).context };
}

// The settle verb an answer that asks pb to act names (rework, run or restack), or null when the session judges it.
export const settleVerb = (question) => answerAct(question)?.does ?? null;

export class QuestionRefused extends Error {}
