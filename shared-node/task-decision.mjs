// An answer about a task is written into the task itself: one line at the end of its text, in the open run's ledger and
// stamped task.json, and in the plan's text of the task while its box is unticked, so a reopened run has it too. Every
// reader (a stage, a pb check such as the test-count guard, the pane) reads the one task text, and an answer is a change.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readLedger, updateLedger } from "./ledger.mjs";
import { writePlanText } from "./plan-boxes.mjs";
import { planFileOf } from "./plan-store.mjs";
import { withTaskLine } from "./plan-text.mjs";
import { taskTitle } from "./questions.mjs";
import { stampedTask } from "./run-task.mjs";

const flat = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const short = (text) => flat(String(text ?? "").trim().split("\n")[0]).replace(/^(.{159}).+$/, "$1…");

export const decisionLine = ({ ambiguity, answer, answeredBy }) => `${answeredBy === "pb" ? "pb decided under auto" : "The human decided"}: ${short(ambiguity)} → ${flat(answer)}`;

const withLine = (text, line) => (flat(text) === "" ? line : `${String(text).trimEnd()}\n\n${line}`);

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
    updateLedger(ledgerPath, (current) => ({ ...current, task: withLine(current.task, line) }));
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
