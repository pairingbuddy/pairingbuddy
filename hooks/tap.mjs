#!/usr/bin/env node
// Tap: records StructuredOutput returns as run artifacts, stores the Workflow runId in the ledger, and
// records a human's AskUserQuestion answer to the gate that is asking.
// Never blocks a tool: every path exits 0. It prints only when a publish answer could not be bound or the keep-local close failed, and then as
// additionalContext, the channel the other hooks use.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// The shared-node modules load inside the try so a packaging failure cannot make the hook exit non-zero.

function logError(taskDir, message) {
  appendFileSync(join(taskDir, "tap-errors.log"), `${new Date().toISOString()} ${message}\n`);
}

// The fix role's label is shared by every fixer the workflows assign (decision 26), so a fix key does not
// name one agent. Each stage lists the fixers its workflow assigns; keep this in step with the fix configs in
// workflows-src/stages/code-safety-net.mjs, code-scenarios.mjs, code-spike-document.mjs, intake.mjs and pr-draft.mjs, and add a new fixer in both.
const FIX_AGENTS_BY_STAGE = {
  "code-safety-net": ["pairingbuddy:refactor-code", "pairingbuddy:refactor-tests"],
  "code-scenarios": ["pairingbuddy:enumerate-scenarios-and-test-cases"],
  "code-spike-document": ["pairingbuddy:document-spike"],
  "intake": ["pairingbuddy:classify-task"],
  "pr-draft": ["pairingbuddy:draft-pull-request"],
};

// A model can pin any key in a schema of its own, so the agent must be the one the key's role names,
// except a fix key, which the stage's assigned fixers may file under.
function agentMayFile(parsed, agentType) {
  if (parsed.role === "fix") return FIX_AGENTS_BY_STAGE[parsed.stage]?.includes(agentType) ?? false;
  return agentType === `pairingbuddy:${parsed.role}`;
}

const pluginRoot = () => process.env.CLAUDE_PLUGIN_ROOT ?? fileURLToPath(new URL("..", import.meta.url));

function tapStructuredOutput({ loadStages, runTypeOf, parseKey, readLedger, updateLedger }, taskDir, ledgerPath, { tool_input: toolInput, agent_type: agentType }) {
  const pbKey = toolInput?.pb_key;
  if (typeof pbKey !== "string") return;
  let parsed;
  try {
    parsed = parseKey(pbKey);
  } catch {
    logError(taskDir, `bad key: ${JSON.stringify(pbKey)}`);
    return;
  }
  if (!agentMayFile(parsed, agentType)) {
    logError(taskDir, `agent mismatch: key ${pbKey} from ${JSON.stringify(agentType)}`);
    return;
  }
  const { stage } = readLedger(ledgerPath);
  if (!stage || stage.name !== parsed.stage) {
    logError(taskDir, `stage mismatch: key ${pbKey}`);
    return;
  }
  if (stage.attempt !== parsed.attempt) {
    logError(taskDir, `attempt mismatch: key ${pbKey}`);
    return;
  }
  // A key at the attempt that pb stage fail just closed still matches it. A done stage takes returns: its last runner's lands after finish.
  if (stage.status === "failed") {
    logError(taskDir, `voided attempt: key ${pbKey}`);
    return;
  }
  const dir = join(taskDir, "artifacts");
  mkdirSync(dir, { recursive: true });
  const temp = join(dir, `.${pbKey}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  writeFileSync(temp, JSON.stringify(toolInput));
  renameSync(temp, join(dir, `${pbKey}.json`));
  writePrBody(taskDir, parsed, toolInput.body);
  // An intake classify-task or fix return sets the ledger taskType as it lands, before the course check; a rollback of a rejected fix puts the kept return's type back.
  if (parsed.stage === "intake" && (parsed.role === "classify-task" || parsed.role === "fix")) updateLedger(ledgerPath, (ledger) => ({ ...ledger, taskType: runTypeOf(loadStages(pluginRoot()), ledger.task, toolInput.task_type) }));
}

// The draft and its redraft (a fix) both carry the PR body, so both roles write pr-body.md.
const PR_BODY_ROLES = ["draft-pull-request", "fix"];

// The newest pr-draft return's body, the draft or a redraft, is the PR body file the later stages read, written whole or not at all.
function writePrBody(taskDir, parsed, body) {
  if (parsed.stage !== "pr-draft" || !PR_BODY_ROLES.includes(parsed.role) || typeof body !== "string") return;
  const runDir = join(taskDir, "..");
  const temp = join(runDir, `.pr-body.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  writeFileSync(temp, body);
  renameSync(temp, join(runDir, "pr-body.md"));
}

const hasStage = (ledger) => Boolean(ledger.stage?.name);

const belongsToStage = (stage, toolInput) =>
  toolInput?.name === `pairingbuddy:${stage.name}` && toolInput?.args?.attempt === stage.attempt;

function tapWorkflow({ readLedger, updateLedger }, taskDir, ledgerPath, toolInput, toolResponse) {
  const runId = toolResponse?.runId;
  if (typeof runId !== "string" || !hasStage(readLedger(ledgerPath))) return;
  let mismatch = null;
  updateLedger(ledgerPath, (ledger) => {
    if (!hasStage(ledger)) return ledger;
    if (!belongsToStage(ledger.stage, toolInput)) {
      mismatch = ledger.stage.name;
      return ledger;
    }
    const transcriptDir = toolResponse?.transcriptDir;
    return { ...ledger, stage: { ...ledger.stage, runId, ...(typeof transcriptDir === "string" ? { transcriptDir } : {}) } };
  });
  if (mismatch !== null) logError(taskDir, `workflow mismatch: ${JSON.stringify(toolInput?.name)} for stage ${mismatch}`);
}

function runGates({ gatesFor, loadStages }, ledger) {
  return gatesFor(loadStages(pluginRoot()), ledger.taskType);
}

// Pure: the binding of a publish answer is computed once by the caller, never here.
function withAnswer(modules, ledger, toolResponse, binding) {
  const answer = modules.gateAnswer(ledger, toolResponse);
  return answer === null ? ledger : modules.recordAnswer(ledger, ledger.needsHuman.gate, answer, runGates(modules, ledger), binding);
}

function say(message) {
  const hookSpecificOutput = { hookEventName: "PostToolUse", additionalContext: message };
  writeSync(1, `${JSON.stringify({ hookSpecificOutput })}\n`);
}

// A publish answer that cannot be bound is not approved. The gate keeps asking with the reason on it, and the hook says so.
function refuseAnswer({ updateLedger }, ledgerPath, gate, e) {
  const reason = `the publish answer could not be bound: ${e.message}`;
  updateLedger(ledgerPath, (current) => (current.needsHuman?.gate === gate ? { ...current, needsHuman: { ...current.needsHuman, reason } } : current));
  say(`Pairing Buddy did not record the ${gate} answer: ${e.message}. ${gate} is still asking.`);
}

// Only tool_response counts: it holds what the human chose, and tool_input is the model's.
function tapQuestion(modules, root, ledgerPath, toolResponse) {
  const { appendRedoFeedback, isBindingRefusal, publishBinding, readLedger, updateLedger, PUBLISH_LABEL, KEEP_LOCAL_LABEL } = modules;
  const ledger = readLedger(ledgerPath);
  // Recorded only on an exact match with the question gate eval issued and stored for the waiting gate.
  const answer = modules.gateAnswer(ledger, toolResponse);
  if (answer === null) return sayUntaken(modules, ledger, toolResponse);
  // A wait outside the gates (a changed test-config) has its own answers, recorded against the question pb stored.
  if (modules.isHumanWait(ledger)) return tapWaitAnswer(modules, root, ledgerPath, ledger, answer);
  let binding;
  if (answer === PUBLISH_LABEL) {
    try {
      binding = publishBinding(root, ledger, ledger.needsHuman.shown ?? null);
    } catch (e) {
      if (!isBindingRefusal(e)) throw e;
      refuseAnswer(modules, ledgerPath, ledger.needsHuman.gate, e);
      return;
    }
  }
  updateLedger(ledgerPath, (current) => withAnswer(modules, current, toolResponse, binding));
  // Only an approval that landed answers the unit's questions.
  if (answer === PUBLISH_LABEL && readLedger(ledgerPath).gates[ledger.needsHuman.gate]?.answer === "approve") modules.clearQuestionsInUnit(root);
  if (answer === "redo") appendRedoFeedback(root, ledger, runGates(modules, ledger), toolResponse);
  if (answer === KEEP_LOCAL_LABEL) closeKeptLocal(modules, root, ledger);
}

// Typed words a question cannot take are not lost in silence: the session hears them and that only a listed choice counts.
function sayUntaken(modules, ledger, toolResponse) {
  const untaken = modules.untakenTypedAnswer(ledger, toolResponse);
  if (untaken === null) return;
  const choices = untaken.labels.map((label) => `"${label}"`).join(", ");
  say(`Pairing Buddy did not record the typed answer "${untaken.typed}": this question takes only one of ${choices}. Ask it again with the same question, and pass on what the human wrote.`);
}

// The answer lands only while the same wait still asks. A file no test run can use is no acceptance: the wait stands and the hook says why.
function tapWaitAnswer(modules, root, ledgerPath, ledger, answer) {
  const { isHumanWait, recordWaitAnswer, updateLedger } = modules;
  const asked = ledger.needsHuman;
  const gates = runGates(modules, ledger);
  let accepted = null;
  try {
    updateLedger(ledgerPath, (current) => {
      if (current.needsHuman?.seq !== asked.seq || !isHumanWait(current)) return current;
      const next = recordWaitAnswer(current, answer, { root, gates });
      accepted = next.configAcceptances?.length > (current.configAcceptances?.length ?? 0) ? next.configAcceptances.at(-1) : null;
      return next;
    });
  } catch (e) {
    say(`Pairing Buddy did not record the answer "${answer}": ${e.message}. The run still waits on the human.`);
    return;
  }
  if (accepted === null) return;
  try {
    modules.acceptConfigInUnit(root, accepted);
  } catch (e) {
    say(`Pairing Buddy recorded "${answer}", but ${e.message}.`);
  }
}

// Removes the unit's worktree while unit.json still names it. Without --force git refuses a dirty worktree, so it stays
// (that refusal is not a failure); the branch stays too. A unit opened the old way has no worktree to remove.
function removeUnitWorktree(modules, root) {
  if (!existsSync(join(root, ".pairingbuddy", "run", "unit.json"))) return;
  const { worktree } = modules.readUnit(root);
  if (typeof worktree !== "string" || !existsSync(worktree)) return;
  try {
    execFileSync("git", ["worktree", "remove", worktree], { cwd: root, encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] });
  } catch (e) {
    // git names a dirty worktree as "modified or untracked files"; any other refusal is reported with git's own reason.
    const reason = String(e.stderr ?? e.message).trim();
    const why = /modified or untracked files/.test(reason) ? "it is dirty (it has uncommitted changes)" : `git would not remove it: ${reason}`;
    say(`Pairing Buddy kept the unit's worktree at ${worktree} because ${why}.`);
  }
}

// Keep local closes the unit, and a publish run ends with it. Each step runs whatever the other did, and a failure is
// said through the hook, since the recorded answer stays: pb publish finishes what is left.
function closeKeptLocal(modules, root, ledger) {
  const runDir = join(root, ".pairingbuddy", "run");
  const failures = [];
  const attempt = (what, step) => {
    try {
      step();
    } catch (e) {
      failures.push(`${what}: ${e.message}`);
    }
  };
  // Kept first, while unit.json still names the unit; keeping never throws.
  if (modules.isPublishRun(ledger)) modules.keepRun(runDir);
  attempt("the unit's worktree was not removed", () => removeUnitWorktree(modules, root));
  attempt("the unit files were not removed", () => modules.closeUnit(runDir));
  if (modules.isPublishRun(ledger)) attempt("the publish run was not ended", () => modules.endRun(runDir));
  if (failures.length > 0) say(`Pairing Buddy recorded keep local at G:publish but could not finish closing (${failures.join("; ")}). Run ${modules.pbCommand("publish")} to finish; it closes the unit and ends the run without pushing.`);
}

function tapRun(modules, root, input) {
  const { loadStages, runTypeOf, parseKey, readLedger, updateLedger } = modules;
  const taskDir = join(root, ".pairingbuddy", "run", "task");
  const ledgerPath = join(taskDir, "ledger.json");
  if (!existsSync(ledgerPath)) return;
  try {
    if (input.tool_name === "StructuredOutput") tapStructuredOutput({ loadStages, runTypeOf, parseKey, readLedger, updateLedger }, taskDir, ledgerPath, input);
    else if (input.tool_name === "Workflow") tapWorkflow({ readLedger, updateLedger }, taskDir, ledgerPath, input.tool_input, input.tool_response);
    else if (input.tool_name === "AskUserQuestion" && input.agent_id === undefined) tapQuestion(modules, root, ledgerPath, input.tool_response);
  } catch (e) {
    logError(taskDir, `error: ${e?.message ?? e}`);
  }
}

try {
  const { KEEP_LOCAL_LABEL, PUBLISH_LABEL, appendRedoFeedback, gateAnswer, gatesFor, isBindingRefusal, publishBinding, recordAnswer, untakenTypedAnswer } = await import("../shared-node/gates.mjs");
  const { parseKey } = await import("../shared-node/keys.mjs");
  const { isPublishRun, readLedger, updateLedger } = await import("../shared-node/ledger.mjs");
  const { pbCommand } = await import("../shared-node/verbs.mjs");
  const { acceptConfigInUnit, clearQuestionsInUnit, closeUnit, endRun, keepRun } = await import("../shared-node/unit-files.mjs");
  const { readUnit } = await import("../shared-node/pr-lint-run.mjs");
  const { findSessionRoot } = await import("../shared-node/run-root.mjs");
  const { loadStages, runTypeOf } = await import("../shared-node/stages.mjs");
  const { isHumanWait, recordWaitAnswer } = await import("../shared-node/human-waits.mjs");
  const input = JSON.parse(readFileSync(0, "utf8"));
  const root = findSessionRoot(input.cwd, input.session_id);
  if (root !== null) tapRun({ acceptConfigInUnit, clearQuestionsInUnit, isHumanWait, recordWaitAnswer, KEEP_LOCAL_LABEL, PUBLISH_LABEL, appendRedoFeedback, closeUnit, endRun, keepRun, gateAnswer, gatesFor, isBindingRefusal, isPublishRun, loadStages, parseKey, pbCommand, publishBinding, readLedger, readUnit, recordAnswer, untakenTypedAnswer, updateLedger, runTypeOf }, root, input);
} catch {
  // not a run situation
}
process.exit(0);
