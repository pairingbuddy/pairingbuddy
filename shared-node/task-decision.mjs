// An answer about a task is written into the task itself: one line at the end of its text, in the open run's ledger and
// stamped task.json, and in the plan's text of the task while its box is unticked, so a reopened run has it too. Every
// reader (a stage, a pb check such as the test-count guard, the pane) reads the one task text, and an answer is a change.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { changesOf } from "./auto-route.mjs";
import { withEdgeGaps } from "./edge-behaviour.mjs";
import { readLedger, updateLedger } from "./ledger.mjs";
import { writePlanText } from "./plan-boxes.mjs";
import { planFileOf } from "./plan-store.mjs";
import { withTaskLine } from "./plan-text.mjs";
import { FIXED_LATER_ANSWER, GO_ON_ANSWER, SETTLED_ANSWER, answerAct, chosenOption, taskTitle } from "./questions.mjs";
import { stampedTask } from "./run-task.mjs";
import { loadStages, stageNamesFor } from "./stages.mjs";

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
// pb's own answers that change nothing: going on as the task says, and its settled notes.
const PB_NO_CHANGE = [GO_ON_ANSWER, SETTLED_ANSWER, FIXED_LATER_ANSWER].map((answer) => flat(answer).replace(/\.$/, ""));
const lower = (text) => text.toLowerCase();

// The option a question declares keeps the work as it is (keep, from acting in gates.mjs); an older question with an act
// and no keep declared its other option that way.
const keepOf = ({ keep, options, act }) => (typeof keep === "string" ? keep : act !== undefined && Array.isArray(options) && options.length === 2 ? options.find((option) => option !== act.answer) : undefined);

// The behaviour a decision adds ({ answer, keep?, options?, act? }), or null: the answer past pb's own words, unless it is
// declared to change nothing (ARCHITECTURE.md, Progress rules: meaning is declared, never told from wording). A typed
// answer that names an offered option is that option (questions.mjs chosenOption). pb's own answer offering no option or act
// is pb going on (a stacking or scope note), no work. Any other answer is the build's to judge.
export function decisionBehaviour(question) {
  if (question?.answeredBy === "pb" && !question.options?.length && answerAct(question) === null) return null;
  const chosen = chosenOption(question ?? {});
  let text = flat(chosen ?? question?.answer);
  for (const prefix of [...ANSWER_PREFIXES, ...ANSWER_PREFIXES]) text = text.replace(prefix, "");
  text = text.replace(/\.$/, "").trim();
  const keep = keepOf(question ?? {});
  const keeps = [...PB_NO_CHANGE, ...(keep === undefined ? [] : [flat(keep).replace(/\.$/, "")])].map(lower);
  return text === "" || keeps.includes(lower(text)) ? null : text;
}

// The step that reads the task for its work list is the route's stage after intake (the scenarios step's test list, a
// refactoring's scope, a config change's). It reads a decision in the task while it is still to run; once it is done, or
// on a route with none (a code mend), no step reads the task for new work, so the decision is kept as an item. A run that
// is no code run (a publish) keeps none.
const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));
function pastWorkList(ledger) {
  if (ledger.kind !== "code") return false;
  const route = stageNamesFor(loadStages(PLUGIN_ROOT), ledger);
  const reader = route[0] === "intake" ? route[1] : undefined;
  return reader === undefined || (Array.isArray(ledger.stages) ? ledger.stages : []).some(({ name, status }) => name === reader && status === "done");
}

// The ledger with the decision's behaviour kept as an item, once the work list is made and the answer adds something. An
// answer that asks pb to act (a rework, a restack) is that act's work, done by the task it settles into, so it adds none
// here; a rework taken into this very task does (handDecisionToBuild).
function withDecisionGap(ledger, question, { taken = false } = {}) {
  const behaviour = !taken && answerAct(question) !== null ? null : decisionBehaviour(question);
  if (behaviour === null || !pastWorkList(ledger)) return ledger;
  const from = { stage: ledger.stage?.name, attempt: ledger.stage?.attempt, step: "decision", ...(typeof question.gate === "string" ? { gate: question.gate } : {}) };
  return { ...ledger, tests: withEdgeGaps(ledger.tests ?? {}, [behaviour], from, "decision", { kind: changesOf(question) }) };
}

// A recommended rework pb took into the open run's own task (cli/pb.mjs questionAdd, while the run was held) is work of
// this task, kept as an item as any decision's is, sent where what it changes says (auto-route.mjs workRoute). Returns the
// item it made, or null (none, or a repeat).
export function handDecisionToBuild(root, question) {
  const ledgerPath = join(root, ".pairingbuddy", "run", "task", "ledger.json");
  if (!existsSync(ledgerPath)) return null;
  const before = readLedger(ledgerPath).tests?.edgeGaps?.length ?? 0;
  updateLedger(ledgerPath, (current) => withDecisionGap(current, question, { taken: true }));
  return readLedger(ledgerPath).tests?.edgeGaps?.[before] ?? null;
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
