// An answer about a task is written into the task itself: one line at the end of its text, in the open run's ledger and
// stamped task.json, and in the plan's text of the task while its box is unticked, so a reopened run has it too. Every
// reader (a stage, a pb check such as the test-count guard, the pane) reads the one task text, and an answer is a change.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { withEdgeGaps } from "./edge-behaviour.mjs";
import { readLedger, updateLedger } from "./ledger.mjs";
import { writePlanText } from "./plan-boxes.mjs";
import { planFileOf } from "./plan-store.mjs";
import { withTaskLine } from "./plan-text.mjs";
import { answerAct, taskTitle } from "./questions.mjs";
import { stampedTask } from "./run-task.mjs";

const flat = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const short = (text) => flat(String(text ?? "").trim().split("\n")[0]).replace(/^(.{159}).+$/, "$1…");

export const decisionLine = ({ ambiguity, answer, answeredBy }) => `${answeredBy === "pb" ? "pb decided under auto" : "The human decided"}: ${short(ambiguity)} → ${flat(answer)}`;

const withLine = (text, line) => (flat(text) === "" ? line : `${String(text).trimEnd()}\n\n${line}`);

// ---------- a decision that adds behaviour is build work ----------
// Live: a question decided under auto in the middle of a task (count only one kind of row, leave out a state, add a test)
// was written into the task text after the test list was made, and the build, which builds what it is handed, built only
// the review's gaps; the next review flagged the decision unmet again. A decision written into the open run's task once
// its test list is made is kept as a gap (decision-<n>, edge-behaviour.mjs), as a review gap is: the build is handed it,
// and the task's end checks it was built. Before the test list, the scenarios step reads it in the task.

// What pb's own answers start with before the decision itself.
const ANSWER_PREFIXES = [/^Do as recommended:\s*/i, /^Follow the human's earlier decision:\s*/i];
// Answers that change nothing: go on, leave or keep it as it is, publish as it is, or a settled note.
const NO_CHANGE = /^(?:go on\b|leave (?:it|them|the work) as\b|keep (?:it|them|the work)?\s*as (?:it is|they are)\b|publish as it is\b|settled:)/i;
// Fewer words than this is a yes, a no or a go-ahead, never a behaviour.
const MIN_WORDS = 4;

// The behaviour a decision's answer adds, or null: the answer past pb's own words, unless it changes nothing.
export function decisionBehaviour(answer) {
  let text = flat(answer);
  for (const prefix of [...ANSWER_PREFIXES, ...ANSWER_PREFIXES]) text = text.replace(prefix, "");
  text = text.replace(/\.$/, "").trim();
  if (text === "" || NO_CHANGE.test(text) || text.split(" ").length < MIN_WORDS) return null;
  return text;
}

const SCENARIOS_STAGE = "code-scenarios";
const pastTestList = (ledger) => (Array.isArray(ledger.stages) ? ledger.stages : []).some(({ name, status }) => name === SCENARIOS_STAGE && status === "done");

// The ledger with the decision's behaviour kept as a gap for the build, when its test list is made and the answer adds
// behaviour. An answer that asks pb to act (a rework, a restack) is that act's work, done by the task it settles into, so
// it adds none here; a rework taken into this very task does (handDecisionToBuild).
function withDecisionGap(ledger, question, { taken = false } = {}) {
  const behaviour = !taken && answerAct(question) !== null ? null : decisionBehaviour(question.answer);
  if (behaviour === null || !pastTestList(ledger)) return ledger;
  const from = { stage: ledger.stage?.name, attempt: ledger.stage?.attempt, step: "decision", ...(typeof question.gate === "string" ? { gate: question.gate } : {}) };
  return { ...ledger, tests: withEdgeGaps(ledger.tests ?? {}, [behaviour], from, "decision") };
}

// A recommended rework pb took into the open run's own task (cli/pb.mjs questionAdd, while the run was held): the stage
// runs again with it as guidance, and its behaviour is build work of this task, kept as a gap as any decision's is.
export function handDecisionToBuild(root, question) {
  const ledgerPath = join(root, ".pairingbuddy", "run", "task", "ledger.json");
  if (existsSync(ledgerPath)) updateLedger(ledgerPath, (current) => withDecisionGap(current, question, { taken: true }));
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

// Writes the answer to question ({ task, ambiguity, answer, answeredBy? }) into its task wherever it is still to do.
// Returns whether any task took it; false (an ended task, the plan's own question) leaves the answer to guidance.
export function writeDecision(root, question) {
  const [title, line, run] = [taskTitle(question.task), decisionLine(question), join(root, ".pairingbuddy", "run")];
  let written = false;
  const ledgerPath = join(run, "task", "ledger.json");
  const ledger = existsSync(ledgerPath) ? readLedger(ledgerPath) : null;
  // The run's task goes by its plan title, else its first line, as its questions name it.
  if (ledger !== null && title !== "" && [ledger.plan?.title, taskTitle(ledger.task)].includes(title)) {
    updateLedger(ledgerPath, (current) => withDecisionGap({ ...current, task: withLine(current.task, line) }, question));
    const jsonPath = join(root, ".pairingbuddy", "task.json");
    const json = readJson(jsonPath);
    if (json !== null && json.run_id === ledger.runId) writeFileSync(jsonPath, JSON.stringify(stampedTask({ description: json.description, context: withLine(json.context, line) }, ledger.runId), null, 2));
    written = true;
  }
  try {
    const file = planFileOf(root, readJson(join(run, "unit.json")).plan);
    const text = withTaskLine(readFileSync(file, "utf8"), title, line);
    if (text !== null) writePlanText(file, text);
    written ||= text !== null;
  } catch {}
  return written;
}
