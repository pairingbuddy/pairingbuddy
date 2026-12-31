// Closing a unit on disk (D19): the I/O half of the unit rules in unit.mjs, which stays pure. Node built-ins, and the pure questions list.
import { planFileOf } from "./plan-store.mjs";
import { appendGuidance } from "./gates.mjs";
import { addQuestions, taskTitle, answerQuestion, answerAct, ceilingNote, closeLikelySettled, isHumanAnswer, isOrderedWork, openQuestions, QuestionRefused, reworkParts, reworkTask, reworkTitles, settleQuestion } from "./questions.mjs";
import { withSkipped, writePlanText } from "./plan-boxes.mjs";
import { parsePlan } from "./plan.mjs";
import { knownTaskTitles, nextTaskNumber } from "./task-numbers.mjs";
import { insertTaskInUnit } from "./plan-text.mjs";
import { existingTaskFor } from "./task-once.mjs";
import { firesFor, stampDetector } from "./detector-born.mjs";
import { decisionBehaviour, writeDecision } from "./task-decision.mjs";
import { publishTask } from "./run-task.mjs";
import { changesOf } from "./auto-route.mjs";
import { parkInputs } from "./auto-loop.mjs";
import { kindOf, withNotes, withProposals } from "./human-queue.mjs";
import { chainOf, ledgerKeyOf, readReworkLedger } from "./rework-ledger.mjs";
import { PROJECT_RUN_FILES, PROPOSALS_FILE, projectFileOf } from "./project-store.mjs";
import { ceilingReached, ceilingStops, pendingReworks } from "./rework-limits.mjs";
import { cpSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The files that belong to one unit: its record and the PR draft's body and lint result.
// home-repo.json, the leak files and the config copy hold for one unit only (shared-node/repo-boundary.mjs, shared-node/leak-check.mjs,
// shared-node/config-seen.mjs).
export const UNIT_FILES = ["unit.json", "pr-body.md", "pr-lint.json", "home-repo.json", "leak-findings.json", "leak-allowed.json", "config-seen.json"];

// The spike setup a spike run records in run/task once G:type has passed.
export const SPIKE_SETUP_FILE = "spike.json";

// The config proposals (human-queue.mjs withProposals): the project's, kept in the project's store (project-store.mjs), so
// every unit's worktree reads the one list and no run's or unit's end removes them.
export { PROPOSALS_FILE };

// An older pb's proposals under a unit's own root join the store's: one the store already holds is not added again, and one
// whose number the store gave to another moves past the last number, its lines naming the new one.
const proposalsIn = (record) => (Array.isArray(record?.proposals) ? record.proposals : []);
function mergeProposals(store, own) {
  const kept = proposalsIn(store);
  const same = (a, b) => a.file === b.file && a.key === b.key && JSON.stringify(a.new) === JSON.stringify(b.new) && a.status === b.status;
  const merged = [...kept];
  for (const proposal of proposalsIn(own)) {
    if (merged.some((one) => same(one, proposal))) continue;
    if (!merged.some((one) => one.n === proposal.n)) {
      merged.push(proposal);
      continue;
    }
    const n = Math.max(0, ...merged.map((one) => (Number.isInteger(one.n) ? one.n : 0))) + 1;
    const lines = proposal.lines && typeof proposal.lines === "object" ? Object.fromEntries(Object.entries(proposal.lines).map(([name, line]) => [name, typeof line === "string" ? line.replace(`config reverse ${proposal.n}`, `config reverse ${n}`) : line])) : proposal.lines;
    merged.push({ ...proposal, n, ...(lines === undefined ? {} : { lines }) });
  }
  return { ...(store ?? {}), proposals: merged };
}
export const proposalsPathOf = (root) => projectFileOf(root, PROPOSALS_FILE, mergeProposals);

// The project's files under run/ that no run's or unit's end removes: the store's (PROJECT_RUN_FILES), kept here too so a
// copy an older pb left under the unit's own root waits for its merge into the store.
const PROJECT_FILES = [".gitignore", ...PROJECT_RUN_FILES];

function removeNamed(runDir, wanted) {
  const present = existsSync(runDir) ? readdirSync(runDir).filter((name) => !PROJECT_FILES.includes(name)) : [];
  const names = wanted === null ? present : present.filter((name) => wanted.includes(name));
  for (const name of names) rmSync(join(runDir, name), { recursive: true, force: true });
  return names;
}

// Abandon: everything under run/ goes, the task included, except the project's files (PROJECT_FILES). Commits, branch
// and refs are not touched. Returns the names removed.
export const abandonRun = (runDir) => removeNamed(runDir, null);

// Keep local: only the unit's own files go, so a later unit cannot pick up this one's body or lint result. The task stays.
export function closeUnit(runDir) {
  keepPlanQuestions(runDir);
  return removeNamed(runDir, UNIT_FILES);
}

// The plan's own questions outlive the unit that carried them: the unanswered ones go back to the plan-level list.
function keepPlanQuestions(runDir) {
  const unitPath = join(runDir, "unit.json");
  if (!existsSync(unitPath)) return;
  const waits = (entry) => kindOf(entry) === "question" && entry.gate === "plan" && entry.answer === undefined;
  const kept = (JSON.parse(readFileSync(unitPath, "utf8")).questions ?? []).filter(waits);
  if (kept.length > 0) writeFileSync(join(runDir, PLAN_QUESTIONS_FILE), `${JSON.stringify({ questions: kept }, null, 2)}\n`);
}

// Where an ended run is kept for the report of its whole task: under the reports folder, which task cleanup keeps.
export const KEPT_RUNS = ["reports", "runs"];

const jsonOf = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

// The unit a run belongs to, as the pane names it: its branch and base. Null with no unit open.
const keyOf = (unit) => (typeof unit?.branch === "string" ? `${unit.branch} ${unit.baseSha}` : null);
const unitKeyOf = (runDir) => keyOf(jsonOf(join(runDir, "unit.json")));

// How many ended tasks keep their runs under reports/runs/: older tasks' runs are removed when a run is kept.
export const MAX_KEPT_TASKS = 20;

const keptRecords = (runsDir) =>
  readdirSync(runsDir)
    .map((runId) => ({ runId, kept: jsonOf(join(runsDir, runId, "kept.json")) }))
    .filter(({ kept }) => kept !== null);

const endedAtOf = ({ kept }) => {
  const at = Date.parse(kept.endedAt);
  return Number.isFinite(at) ? at : -Infinity;
};

// A run with no unit is a task of its own.
const taskOf = ({ runId, kept }) => kept.unit ?? `run ${runId}`;

// The kept runs as tasks: the runs that name one unit are one task, dated by its last run; newest first.
function keptTasks(runsDir) {
  const tasks = new Map();
  for (const record of keptRecords(runsDir)) {
    const task = taskOf(record);
    const seen = tasks.get(task) ?? { task, runIds: [], endedAt: -Infinity };
    tasks.set(task, { task, runIds: [...seen.runIds, record.runId], endedAt: Math.max(seen.endedAt, endedAtOf(record)) });
  }
  return [...tasks.values()].sort((a, b) => b.endedAt - a.endedAt);
}

// The unit with the doubts added as pb decided them (questions.mjs addQuestions), each decision also written into its task
// (task-decision.mjs), so every step after it reads the decision. G:publish lists them for the human's end review.
// A doubt raised in a task a detector added, while that detector fires at HEAD, carries its key (detector-born.mjs), so pb
// retires it once the detector stops firing.
export function decideInUnit(root, unit, { gate, task, doubts }) {
  const next = addQuestions(unit, { gate, task, doubts, detector: detectorStampOf(root, unit, task) });
  for (const question of next.questions.slice(next.questions.length - doubts.length)) writeDecision(root, question);
  return next;
}

// The key a question raised in the task carries, or null; a detector git cannot read stamps nothing.
function detectorStampOf(root, unit, task) {
  try {
    return stampDetector(task, firesFor(root, unit));
  } catch {
    return null;
  }
}

// The doubts a run raised, decided by pb on the open unit's questions. With no unit open there is nowhere to keep them:
// the gate asks them then and there (unitIsOpen).
export function deferQuestionsInUnit(root, { gate, task, doubts }) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  writeJson(path, decideInUnit(root, JSON.parse(readFileSync(path, "utf8")), { gate, task, doubts }));
}

// What an auto gate set aside on the unit in one write: its questions, decided by pb (one carries autoAnswer when pb was
// handed its answer), the findings it accepted with a note, and the notes the rework limits left for the draft
// (shared-node/rework-limits.mjs), each { task, note }.
export function queueAtGate(root, { gate, task, doubts, accepted = [], notes = [] }) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  const unit = decideInUnit(root, JSON.parse(readFileSync(path, "utf8")), { gate, task, doubts });
  const acceptedNotes = accepted.map(({ finding, note }) => ({ gate, task: taskTitle(task), finding, note }));
  const next = withNotes({
    ...unit,
    ...(acceptedNotes.length > 0 ? { acceptedFindings: [...(unit.acceptedFindings ?? []), ...acceptedNotes] } : {}),
  }, notes.map((note) => ({ gate, ...note })));
  writeJson(path, next);
}

// The questions the session raised with no unit open: about the plan, not a unit's work.
export const PLAN_QUESTIONS_FILE = "plan-questions.json";
export const planQuestionsPathOf = (root) => join(root, ".pairingbuddy", "run", PLAN_QUESTIONS_FILE);

// Where the human's queue is kept (human-queue.mjs): on the open unit, else on the plan-level list.
export const queuePathOf = (root) => (unitIsOpen(root) ? join(root, ".pairingbuddy", "run", "unit.json") : planQuestionsPathOf(root));

// A unit that opens carries the plan-level questions, so the human sees them beside its own.
export function takePlanQuestions(root) {
  const path = planQuestionsPathOf(root);
  if (!existsSync(path)) return;
  const unitPath = join(root, ".pairingbuddy", "run", "unit.json");
  const unit = JSON.parse(readFileSync(unitPath, "utf8"));
  writeJson(unitPath, { ...unit, questions: [...(unit.questions ?? []), ...(JSON.parse(readFileSync(path, "utf8")).questions ?? [])] });
  rmSync(path);
}

const recordAt = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});

// The human's queue as every reader sees it: the record where it is kept (an empty one when there is none), with the
// project's config proposals, each as it was proposed and settled (readProposals).
export const readQueue = (root) => withProposals(recordAt(queuePathOf(root)), recordAt(proposalsPathOf(root)));
export const readProposals = (root) => recordAt(proposalsPathOf(root)).proposals ?? [];

// The human approved G:publish over the unit's open questions: they are answered, so they leave the unit. The gate record
// keeps them (its doubts), and they come back if the approval stops standing (reopenApprovedDoubts). No unit open, or none
// held, writes nothing.
export function clearQuestionsInUnit(root) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  if (!existsSync(path)) return;
  const { questions, ...unit } = JSON.parse(readFileSync(path, "utf8"));
  if (questions === undefined) return;
  // Plan questions belong to the plan, and an answer the session has not settled may still ask for a change: both stay, as
  // do the queue's notes, which no answer to a question closes.
  const kept = (questions ?? []).filter((question) => kindOf(question) !== "question" || question.gate === "plan" || (typeof question.answer === "string" && question.settled === undefined));
  if (kept.length > 0) unit.questions = kept;
  writeJson(path, unit);
}

// An approval that no longer stands (HEAD moved past it, its draft changed) no longer answers the doubts it was given over:
// each comes back as an open question of the unit, unless the unit already holds it.
export function reopenApprovedDoubts(root, record) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  const doubts = Array.isArray(record?.doubts) ? record.doubts.filter((doubt) => typeof doubt?.ambiguity === "string" && doubt.ambiguity !== "") : [];
  if (!existsSync(path) || doubts.length === 0) return 0;
  const unit = JSON.parse(readFileSync(path, "utf8"));
  const held = new Set((unit.questions ?? []).map(({ ambiguity }) => ambiguity));
  const back = doubts.filter(({ ambiguity }) => !held.has(ambiguity)).map(({ step, ambiguity, task }) => ({ gate: "G:publish", task: task ?? "the unit", step: step ?? "the session", ambiguity }));
  if (back.length === 0) return 0;
  writeJson(path, { ...unit, questions: [...(unit.questions ?? []), ...back] });
  return back.length;
}

export const writeJson = (path, value) => {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, path);
};

// The human answered question n of the open unit (pb human answer, from /pb-questions): the answer lands on the question
// and is written into its task (task-decision.mjs); a task no longer to do, or the plan's own question, gets it as
// guidance instead. Returns the question and how many stay open. Throws a QuestionRefused with no unit open, no such
// question or no answer.
export function answerQuestionInUnit(root, n, text, at = new Date().toISOString()) {
  const path = queuePathOf(root);
  if (!existsSync(path)) throw new QuestionRefused("no unit is open, so there is no question for you to answer");
  const unit = answerQuestion(JSON.parse(readFileSync(path, "utf8")), n, text, at);
  writeJson(path, unit);
  const question = unit.questions[n - 1];
  if (!writeDecision(root, question)) appendGuidance(root, [{ agent: "all", timestamp: at, context: `answer to a question for you, raised at ${question.gate} in ${question.task}`, feedback: `Question: ${question.ambiguity}\nAnswer: ${question.answer}` }]);
  return { question, open: openQuestions(unit).count };
}

// Words the human typed where pb listed no question (a stop, a gate's choice) kept as an answered question of the task
// that asked, and written into that task as any answer is.
export function addAnsweredInUnit(root, question) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  const unit = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  if (unit !== null) writeJson(path, { ...unit, questions: [...(unit.questions ?? []), question] });
  writeDecision(root, question);
}

// What settling question n as `how` does, by who decides: the human's answer is final, so an answer of theirs that asks pb
// to act (answerAct) is carried out whatever verb the session gives; the session's explicit verb wins over pb's own answer,
// which only proposed. "run" (an older pb's) only records it, since pb runs every final check it can; any verb the answer
// does not ask for besides rework keeps it.
export function settleVerbOf(question, how) {
  const act = answerAct(question)?.does ?? null;
  if (act !== null && isHumanAnswer(question)) return act;
  if (how === "rework") return "rework";
  return act !== null && act === how ? act : "keep";
}

// The session settled the answer to question n at a task boundary (settleVerbOf decides what it does). "rework" adds a
// task that changes the work already done: in the plan before the unit's next task, or with no plan as the unit's own next
// step (pendingRework); a question pb kept is reopened (settleQuestion). Every rework is a round of the rework ledger
// (rework-limits.mjs); one not isOrderedWork past the ceiling is kept with a note saying so. unitPath: the unit.json to
// settle in when it is not the open unit's (a parked unit's copy); the plan and the rework ledger are the root's.
export function settleQuestionInUnit(root, n, how, { unitPath: path = join(root, ".pairingbuddy", "run", "unit.json") } = {}) {
  if (!existsSync(path)) throw new QuestionRefused("no unit is open, so there is no answer to settle");
  const unit = JSON.parse(readFileSync(path, "utf8"));
  const does = isDraftText(unit, unit.questions?.[n - 1]) ? "keep" : settleVerbOf(unit.questions?.[n - 1], how);
  if (does !== "rework") {
    writeJson(path, settleQuestion(unit, n, does));
    return { settled: does };
  }
  settleQuestion(unit, n, "rework", ""); // refuses an unknown, unanswered or settled question before anything is written
  const question = unit.questions[n - 1];
  const planPath = typeof unit.plan === "string" && unit.plan !== "" ? planFileOf(root, unit.plan) : null;
  const planText = planPath === null ? null : readFileSync(planPath, "utf8");
  const planUnits = planText === null ? [] : parsePlan(planText).units;
  const planTasks = planUnits.find(({ unit: name }) => name === unit.unit)?.tasks ?? [];
  // One answer, one rework task (task-once.mjs): the same answer settled again runs as the task it already has.
  const existing = existingTaskFor({ tasks: [...planTasks, ...(unit.tasks ?? [])], questions: unit.questions }, { question });
  if (existing !== null) {
    writeJson(path, settleQuestion(unit, n, "rework", existing));
    return { settled: "rework", task: existing, existing: true };
  }
  if (!isOrderedWork(question) && ceilingReached(chainOf(readReworkLedger(root), ledgerKeyOf(unit)).entries, pendingReworks(unit) + 1)) {
    writeJson(path, withNotes(settleQuestion(unit, n, "keep"), [{ gate: question.gate, task: question.task, note: ceilingNote(question.ambiguity) }]));
    return { settled: "keep", ceiling: true };
  }
  // A rework of behaviour and structure runs as two tasks, each on the route that can do its items (questions.mjs
  // reworkParts): the behaviour first, then the structure, numbered in turn. The number is the next of the whole plan's,
  // which the cut title keeps, so a title cut before what tells two units apart is still the plan's only one.
  const planTitles = planUnits.flatMap(({ tasks }) => tasks.map(({ title: each }) => each));
  const name = unit.unit ?? unit.branch;
  const known = knownTaskTitles(root, unit, planTitles);
  const parts = reworkParts(question);
  const numbers = parts.map((_, i) => nextTaskNumber("Rework", known) + i);
  const titles = numbers.map((k) => reworkTask(name, k, question).title);
  const tasks = parts.map((part, i) => reworkTask(name, numbers[i], question, { part, other: parts.length === 2 ? titles[1 - i] : null }));
  const [{ title }] = tasks;
  // The plan is checked before it is written, and before the unit's record is: a refusal leaves both as they were.
  if (planPath !== null) writePlanText(planPath, insertTaskInUnit(planText, unit.unit, tasks.map(({ text }) => text).join("\n")));
  const settled = settleQuestion(unit, n, "rework", title);
  const also = tasks.length === 2 ? { ...settled, questions: settled.questions.map((q, i) => (i === n - 1 ? { ...q, reworkAlso: tasks[1].title } : q)) } : settled;
  writeJson(path, also);
  return { settled: "rework", task: title, ...(tasks.length === 2 ? { also: tasks[1].title } : {}) };
}

// A question the publish run asked that declares no code change is the draft's text, listed in its body: never a rework.
const isDraftText = (unit, q) => q?.task === publishTask({ ...unit, tasks: [] }, []).description && changesOf(q) === null;
export const draftCorrections = (unit) => (unit.questions ?? []).filter((q) => isDraftText(unit, q)).map(decisionBehaviour).filter(Boolean);

// A plan's rework `title` the ceiling stops (ceilingStops) is kept as the doubt a rework past it is and skipped by pb in the
// plan, so nothing waits on it (Progress rule 0). Returns whether it was set aside.
export function setReworkAside(root, title) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  const unit = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  if (unit === null || !ceilingStops(unit, chainOf(readReworkLedger(root), ledgerKeyOf(unit)).entries, title)) return false;
  const asked = unit.questions.filter((q) => q.settled === "rework" && reworkTitles(q).includes(title));
  const planPath = planFileOf(root, unit.plan);
  writePlanText(planPath, withSkipped(readFileSync(planPath, "utf8"), { path: unit.plan, title }, ceilingNote(asked[0]?.ambiguity ?? title), { park: { inputs: parkInputs(root, [unit.base].filter(Boolean)), refs: [unit.base].filter(Boolean) } }));
  writeJson(path, withNotes({ ...unit, questions: unit.questions.map((q) => (asked.includes(q) ? { ...q, settled: "keep" } : q)) }, asked.map((q) => ({ gate: q.gate, task: q.task, note: ceilingNote(q.ambiguity) }))));
  return true;
}

// The human agreed the open unit's probably-settled questions are settled (pb human answer settled): each is closed at
// once. Their answer guides nothing, so no guidance is added. Returns how many closed and how many stay open.
export function closeLikelySettledInUnit(root, at = new Date().toISOString()) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  if (!existsSync(path)) throw new QuestionRefused("no unit is open, so there is no question for you to close");
  const { unit, closed } = closeLikelySettled(JSON.parse(readFileSync(path, "utf8")), at);
  if (closed === 0) throw new QuestionRefused("no open question is marked probably settled");
  writeJson(path, unit);
  return { closed, open: openQuestions(unit).count };
}

export const unitIsOpen = (root) => existsSync(join(root, ".pairingbuddy", "run", "unit.json"));

// The task of the run just kept counts first, so it is never the one removed.
function pruneKeptRuns(runsDir, keptRunId) {
  const own = taskOf({ runId: keptRunId, kept: jsonOf(join(runsDir, keptRunId, "kept.json")) });
  const tasks = keptTasks(runsDir);
  const ordered = [...tasks.filter(({ task }) => task === own), ...tasks.filter(({ task }) => task !== own)];
  for (const { runIds } of ordered.slice(MAX_KEPT_TASKS)) {
    for (const runId of runIds) rmSync(join(runsDir, runId), { recursive: true, force: true });
  }
}

// Copies run/task (its ledger and returns) to reports/runs/<runId>/ before the run goes, with kept.json naming its unit and
// what `extra` adds (the pull request a publish opened). Called while unit.json is still there. Best effort: the copy is
// only for the report, so a failed one never stops a run from ending.
export function keepRun(runDir, extra = {}) {
  const taskDir = join(runDir, "task");
  const runId = jsonOf(join(taskDir, "ledger.json"))?.runId;
  if (typeof runId !== "string" || !/^[\w-][\w.-]*$/.test(runId)) return;
  const kept = join(runDir, "..", ...KEPT_RUNS, runId);
  try {
    // pb's record of each runner call is also in the runner's return, which the tap keeps as the call's artifact.
    const results = join(taskDir, "results");
    cpSync(taskDir, kept, { recursive: true, filter: (source) => source !== results });
    writeFileSync(join(kept, "kept.json"), JSON.stringify({ unit: unitKeyOf(runDir), endedAt: new Date().toISOString(), ...extra }));
    pruneKeptRuns(join(kept, ".."), runId);
  } catch {
    // The run still ends; its report shows less.
  }
}

// Ends the run that closed its unit: only run/task and the last question it asked (question.md) go. Used for a publish run,
// which has nothing left to do once the unit is closed.
export const endRun = (runDir) => removeNamed(runDir, ["task", "question.md"]);
