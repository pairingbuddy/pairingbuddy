// An older pb kept a unit's questions past 20 only as a count (unit.json questionsMore), so their text left the unit and
// /pb-questions could show none of them. The next pb call rebuilds each one from where pb still holds its text, and turns
// each it cannot rebuild into a question that says its text is lost, so every question counted is one the unit lists.
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { proposalChanges, recordConfigChange } from "./config-known.mjs";
import { PROPOSABLE } from "./config-propose.mjs";
import { carriedReviewDoubt, finalChecksDoubt, isHumanApproved, reviewQueuedAtTaskEnd, triageUnfixed } from "./gates.mjs";
import { standingFinalChecks } from "./gate-facts.mjs";
import { withNotes } from "./human-queue.mjs";
import { configFileOf } from "./plan-store.mjs";
import { addQuestions, holdsDoubt } from "./questions.mjs";
import { KEPT_RUNS, queuePathOf, readQueue, writeJson } from "./unit-files.mjs";

// The field an older pb wrote; nothing writes it now.
export const LEGACY_COUNT = "questionsMore";

export const LOST_QUESTION = {
  gate: "lost",
  task: "unknown task",
  step: "kept only as a count by an older pb",
  ambiguity: "An older pb kept this question only as a count, so its text is lost. If you know what it asked, the session can add it again with pb question add. Then answer this one to close it.",
  options: ["Close it: added again or not needed"],
};

const jsonOf = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

// The unit's runs that may hold a question's text: each kept run of this unit, and the run in progress.
function unitRuns(root, unit) {
  const key = `${unit.branch} ${unit.baseSha}`;
  const runsDir = join(root, ".pairingbuddy", ...KEPT_RUNS);
  const kept = existsSync(runsDir)
    ? readdirSync(runsDir).sort().filter((runId) => jsonOf(join(runsDir, runId, "kept.json"))?.unit === key).map((runId) => ({ runId, dir: join(runsDir, runId), ledger: jsonOf(join(runsDir, runId, "ledger.json")) }))
    : [];
  const taskDir = join(root, ".pairingbuddy", "run", "task");
  const current = { runId: null, dir: taskDir, ledger: jsonOf(join(taskDir, "ledger.json")) };
  return [...kept, current].filter(({ ledger }) => ledger !== null && typeof ledger === "object");
}

// Every question pb raised for the unit whose text it can still read, as { gate, task, doubt }:
// - the doubts a gate deferred (its record keeps them);
// - the final checks G:scenarios left on the unit when auto passed it (the run's scenarios keep them);
// - the problems a ticked task's review left unfixed, carried into the unit (the kept run's review keeps them).
function rebuildable(root, unit, contract) {
  const carried = new Set(Array.isArray(unit.reviewsCarried) ? unit.reviewsCarried : []);
  const found = [];
  for (const { runId, dir, ledger } of unitRuns(root, unit)) {
    const gates = ledger.gates && typeof ledger.gates === "object" ? ledger.gates : {};
    for (const [gate, record] of Object.entries(gates)) {
      for (const doubt of Array.isArray(record?.deferred) ? record.deferred : []) {
        if (typeof doubt?.ambiguity === "string") found.push({ gate, task: doubt.task ?? ledger.task, doubt });
      }
    }
    const scenarios = gates["G:scenarios"];
    if (scenarios?.source === "auto" && !Array.isArray(scenarios.deferred)) {
      const checks = standingFinalChecks(join(dir, "artifacts"), ledger);
      if (checks !== undefined) found.push({ gate: "G:scenarios", task: ledger.task, doubt: finalChecksDoubt(checks) });
    }
    if (runId !== null && carried.has(runId) && !isHumanApproved(ledger, "G:task-end") && !reviewQueuedAtTaskEnd(ledger)) {
      const left = triageUnfixed(join(dir, "artifacts"), ledger, contract).queued;
      if (left.length > 0) found.push({ gate: "G:task-end", task: ledger.task, doubt: carriedReviewDoubt(ledger, left) });
    }
  }
  return found;
}

// The unit with its counted questions rebuilt, and what came back: { unit, rebuilt, lost }, or null when the unit holds no
// count. Pure apart from reading the runs.
export function recoverCountedQuestions(root, unit, contract) {
  if (!Object.hasOwn(unit ?? {}, LEGACY_COUNT)) return null;
  const { [LEGACY_COUNT]: count, ...rest } = unit;
  const counted = Number.isInteger(count) && count > 0 ? count : 0;
  let next = rest;
  let rebuilt = 0;
  for (const { gate, task, doubt } of rebuildable(root, unit, contract)) {
    const questions = Array.isArray(next.questions) ? next.questions : [];
    if (questions.some((question) => holdsDoubt(question, doubt.ambiguity))) continue;
    next = addQuestions(next, { gate, task, doubts: [doubt] }, { joinRepeats: false });
    rebuilt++;
  }
  const lost = Math.max(0, counted - rebuilt);
  for (let i = 0; i < lost; i++) {
    next = { ...next, questions: [...(Array.isArray(next.questions) ? next.questions : []), { ...LOST_QUESTION }] };
  }
  return { unit: next, rebuilt, lost };
}

// An older pb kept two queues beside the unit's questions: the open notes a follow-up's review left (unit.json openNotes)
// and the session's config proposals (run/config-proposals.json). The next pb call folds both into the one queue
// (human-queue.mjs) and removes them; an applied proposal's change is recorded as known (config-known.mjs). True once it
// folded one in, null when none was left. Never throws: a store it cannot read waits for the next call.
export function healHumanQueue(root) {
  try {
    const legacy = join(root, ".pairingbuddy", "run", "config-proposals.json");
    const { openNotes = [], ...record } = readQueue(root);
    if (openNotes.length === 0 && !existsSync(legacy)) return null;
    const proposals = (existsSync(legacy) ? JSON.parse(readFileSync(legacy, "utf8")).proposals ?? [] : []).map((proposal) => ({ kind: "proposal", ...proposal }));
    const texts = Object.fromEntries(PROPOSABLE.map((file) => [file, existsSync(configFileOf(root, file)) ? readFileSync(configFileOf(root, file), "utf8") : null]));
    for (const change of proposalChanges(proposals, texts)) recordConfigChange(root, change);
    const healed = withNotes(record, openNotes);
    writeJson(queuePathOf(root), { ...healed, questions: [...(healed.questions ?? []), ...proposals] });
    rmSync(legacy, { force: true });
    return true;
  } catch {
    return null;
  }
}
