// Closing a unit on disk (D19): the I/O half of the unit rules in unit.mjs, which stays pure. Node built-ins, and the pure questions list.
import { planFileOf } from "./plan-store.mjs";
import { appendGuidance } from "./gates.mjs";
import { addQuestions, taskTitle, answerQuestion, answerAct, closeLikelySettled, openQuestions, QuestionRefused, reworkCount, reworkTask, settleQuestion } from "./questions.mjs";
import { insertTaskInUnit } from "./plan-text.mjs";
import { writeDecision } from "./task-decision.mjs";
import { openNotes, settlesAsNote } from "./rework-cap.mjs";
import { recordConfigChange } from "./config-known.mjs";
import { cpSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The files that belong to one unit: its record and the PR draft's body and lint result.
// home-repo.json, the leak files and the config copy hold for one unit only (shared-node/repo-boundary.mjs, shared-node/leak-check.mjs,
// shared-node/config-seen.mjs).
export const UNIT_FILES = ["unit.json", "pr-body.md", "pr-lint.json", "home-repo.json", "leak-findings.json", "leak-allowed.json", "config-seen.json"];

// The spike setup a spike run records in run/task once G:type has passed.
export const SPIKE_SETUP_FILE = "spike.json";

function removeNamed(runDir, wanted) {
  const present = existsSync(runDir) ? readdirSync(runDir).filter((name) => name !== ".gitignore") : [];
  const names = wanted === null ? present : present.filter((name) => wanted.includes(name));
  for (const name of names) rmSync(join(runDir, name), { recursive: true, force: true });
  return names;
}

// Abandon: everything under run/ goes, the task included, except run/.gitignore. Commits, branch and refs are not touched.
// Returns the names removed.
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
  const kept = (JSON.parse(readFileSync(unitPath, "utf8")).questions ?? []).filter(({ gate, answer }) => gate === "plan" && answer === undefined);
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

// The test-config hash the human last accepted in this unit's kept runs: the acceptances are followed from the unit's own
// hash, run by run in the order they ended, so only a chain that starts at the unit counts. Null when there is none. Runs
// of other units never count.
export function keptAcceptedConfigHash(root, unit) {
  const runsDir = join(root, ".pairingbuddy", ...KEPT_RUNS);
  const key = keyOf(unit);
  if (key === null || !existsSync(runsDir)) return null;
  const acceptances = keptRecords(runsDir)
    .filter(({ kept }) => kept.unit === key)
    .sort((a, b) => endedAtOf(a) - endedAtOf(b))
    .flatMap(({ runId }) => {
      const recorded = jsonOf(join(runsDir, runId, "ledger.json"))?.configAcceptances;
      return Array.isArray(recorded) ? [...recorded].sort((a, b) => a?.seq - b?.seq) : [];
    });
  const last = acceptances.reduce((hash, accepted) => (accepted?.oldHash === hash && typeof accepted.newHash === "string" ? accepted.newHash : hash), unit.configHash);
  return last === unit.configHash ? null : last;
}

// An open unit's record that cannot take the accepted test-config. The run's ledger has pinned it already.
export class UnitConfigRefused extends Error {}

const unitRecordFor = (path) => {
  const why = "the unit cannot pin the accepted test-config. The run's ledger has pinned it";
  let unit;
  try {
    unit = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new UnitConfigRefused(`run/unit.json is unreadable, so ${why}: ${e.message}`);
  }
  if (!Array.isArray(unit?.tasks)) throw new UnitConfigRefused(`run/unit.json has no tasks list, so ${why}`);
  return unit;
};

// A test-config the human accepted while a unit is open is pinned in the unit too, so its hash never falls behind the
// run's ledger and pb publish does not refuse it. pb human accept and the tap's Accept both come here.
// The change is recorded for every run too (shared-node/config-known.mjs), so a parked unit's run pinned at the old hash
// does not hold on it.
export function acceptConfigInUnit(root, { oldHash, newHash, seq }) {
  if (oldHash !== undefined) recordConfigChange(root, { file: "test-config.json", oldHash, newHash, how: "accepted" });
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  if (!existsSync(path)) return;
  const unit = unitRecordFor(path);
  if (unit.configHash === newHash) return;
  const configAcceptances = [...(unit.configAcceptances ?? []), { oldHash: unit.configHash, newHash, seq }];
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ ...unit, configHash: newHash, configAcceptances }, null, 2)}\n`);
  renameSync(temp, path);
}

// A git-config change the human applied (pb human config apply) is pinned in the open unit, so pb publish does not read it
// as changed since the unit opened. A unit that never recorded a git-config hash is left as it is.
export function pinGitConfigInUnit(root, newHash) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  if (!existsSync(path)) return;
  const unit = JSON.parse(readFileSync(path, "utf8"));
  if (unit.gitConfigHash === undefined || unit.gitConfigHash === newHash) return;
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ ...unit, gitConfigHash: newHash }, null, 2)}\n`);
  renameSync(temp, path);
}

// The doubts an auto pass deferred, added to the open unit's questions so G:publish asks them before anything goes out.
// With no unit open there is nowhere to keep them: the gate asks them then and there (unitIsOpen).
export function deferQuestionsInUnit(root, { gate, task, doubts }) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  const unit = JSON.parse(readFileSync(path, "utf8"));
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(addQuestions(unit, { gate, task, doubts }), null, 2)}\n`);
  renameSync(temp, path);
}

// What an auto gate set aside on the unit in one write: its questions (one pb answers itself carries autoAnswer), the
// findings it accepted with a note, the loss-of-work findings pb sent to rework once, so it never does so twice, and the
// open notes a follow-up's review left (shared-node/rework-cap.mjs), each { task, note }.
export function queueAtGate(root, { gate, task, doubts, accepted = [], autoReworked = [], notes = [] }) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  const unit = addQuestions(JSON.parse(readFileSync(path, "utf8")), { gate, task, doubts });
  const acceptedNotes = accepted.map(({ finding, note }) => ({ gate, task: taskTitle(task), finding, note }));
  const next = {
    ...unit,
    ...(acceptedNotes.length > 0 ? { acceptedFindings: [...(unit.acceptedFindings ?? []), ...acceptedNotes] } : {}),
    ...(autoReworked.length > 0 ? { autoReworked: [...(unit.autoReworked ?? []), ...autoReworked] } : {}),
    ...(notes.length > 0 ? { openNotes: [...(unit.openNotes ?? []), ...notes.map((note) => ({ gate, ...note }))] } : {}),
  };
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(temp, path);
}

// The questions the session raised with no unit open: about the plan, not a unit's work.
export const PLAN_QUESTIONS_FILE = "plan-questions.json";
export const planQuestionsPathOf = (root) => join(root, ".pairingbuddy", "run", PLAN_QUESTIONS_FILE);

// A unit that opens carries the plan-level questions, so the human sees them beside its own.
export function takePlanQuestions(root) {
  const path = planQuestionsPathOf(root);
  if (!existsSync(path)) return;
  const unitPath = join(root, ".pairingbuddy", "run", "unit.json");
  const unit = JSON.parse(readFileSync(unitPath, "utf8"));
  writeJson(unitPath, { ...unit, questions: [...(unit.questions ?? []), ...(JSON.parse(readFileSync(path, "utf8")).questions ?? [])] });
  rmSync(path);
}

// The plan-level list as it stands, an empty record when there is none.
export function readPlanQuestions(root) {
  const path = planQuestionsPathOf(root);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

// The human approved G:publish over the unit's open questions: they are answered, so they leave the unit. The gate record
// keeps them (its doubts), and they come back if the approval stops standing (reopenApprovedDoubts). No unit open, or none
// held, writes nothing.
export function clearQuestionsInUnit(root) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  if (!existsSync(path)) return;
  const { questions, ...unit } = JSON.parse(readFileSync(path, "utf8"));
  if (questions === undefined) return;
  // Plan questions belong to the plan, and an answer the session has not settled may still ask for a change: both stay.
  const kept = (questions ?? []).filter((question) => question.gate === "plan" || (typeof question.answer === "string" && question.settled === undefined));
  if (kept.length > 0) unit.questions = kept;
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(unit, null, 2)}\n`);
  renameSync(temp, path);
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

const writeJson = (path, value) => {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, path);
};

// The human answered question n of the open unit (pb human answer, from /pb-questions): the answer lands on the question
// and is written into its task (task-decision.mjs); a task no longer to do, or the plan's own question, gets it as
// guidance instead. Returns the question and how many stay open. Throws a QuestionRefused with no unit open, no such
// question or no answer.
export function answerQuestionInUnit(root, n, text, at = new Date().toISOString()) {
  const unitPath = join(root, ".pairingbuddy", "run", "unit.json");
  const path = existsSync(unitPath) ? unitPath : planQuestionsPathOf(root);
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

// The session settled the human's answer to question n at a task boundary. An answer that asks pb to act (answerAct) is
// carried out whatever verb is given: "run" queues its checks, which pb runs before pr-draft (pb final-check run);
// "rework" adds a task that changes the work already done: in the plan before the unit's next task, or with no plan as the
// unit's own next step (pendingRework). Any other answer is kept, unless the session settles it as rework: it only
// guides the steps. The human's answer has no cap: each rework task is their own answer asking for it. pb's own rework
// answer past the cap on reworks born of a review (shared-node/rework-cap.mjs) is settled as keep, as an open note.
export function settleQuestionInUnit(root, n, how) {
  const path = join(root, ".pairingbuddy", "run", "unit.json");
  if (!existsSync(path)) throw new QuestionRefused("no unit is open, so there is no answer to settle");
  const unit = JSON.parse(readFileSync(path, "utf8"));
  const does = answerAct(unit.questions?.[n - 1])?.does ?? (how === "rework" ? "rework" : "keep");
  if (does !== "rework") {
    writeJson(path, settleQuestion(unit, n, does));
    return { settled: does };
  }
  const kept = settleQuestion(unit, n, "keep"); // refuses an unknown, unanswered or settled question before anything is written
  const question = unit.questions[n - 1];
  if (settlesAsNote(unit, question)) {
    const notes = openNotes([question], question.task).map((note) => ({ gate: question.gate, ...note }));
    writeJson(path, { ...kept, openNotes: [...(unit.openNotes ?? []), ...notes] });
    return { settled: "keep", noted: true, why: "the unit had its one follow-up rework in a row, so pb's own rework answer is an open note for the human at G:publish" };
  }
  const { title, text } = reworkTask(unit.unit ?? unit.branch, reworkCount(unit) + 1, question);
  const planPath = typeof unit.plan === "string" && unit.plan !== "" ? planFileOf(root, unit.plan) : null;
  if (planPath !== null) writeFileSync(planPath, insertTaskInUnit(readFileSync(planPath, "utf8"), unit.unit, text));
  writeJson(path, settleQuestion(unit, n, "rework", title));
  return { settled: "rework", task: title };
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
