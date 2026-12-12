// Gate rules: what hooks/gate.mjs enforces once it has found run state. Every problem is thrown:
// a Denied carries the reason meant for the caller, and any other error also denies.
// Node built-ins only.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { withoutCall } from "./call-results.mjs";
import { isCheckpointCall, isKey, keyFitsStep, parseRollbackArgs } from "./checkpoint.mjs";
import { parseKey } from "./keys.mjs";
import { answeredGate, blockingGate, gatesFor, isGateQuestionCall, pendingQuestion } from "./gates.mjs";
import { LedgerShaMismatch, ownerAgeMs, readLedger, updateLedger } from "./ledger.mjs";
import { d17Denial } from "./d17.mjs";
import { commonDirectory, findRepo } from "./git-files.mjs";
import { checkboxes } from "./plan-boxes.mjs";
import { bindSession, sessionsDirectory } from "./run-root.mjs";
import { PLUGIN_ROOT, PREFIX, bundleHash, bundlePath, calledStage, matchesBundle, suppliedScripts, workflowName } from "./stage-calls.mjs";
import { graphFor, isStageActive, isStageUnstarted, loadStages, nextAttempt, nextStage, pipelineAgents, startLeaseSecondsLeft } from "./stages.mjs";
import { disguisesPb, pbInvocations, pbWithEnvironment } from "./shell-calls.mjs";
import { writtenPaths } from "./shell-writes.mjs";
import { shellWord } from "./shell-word.mjs";
import { STAGE_STOP_REASONS } from "./stop-codes.mjs";
import { cleanAttemptLedger } from "./attempt-start.mjs";
import { SHIM_DIR, VERB_CLASSES, classOf, humanCommand, isHelpLine, matchVerb, shaMismatchRemedy } from "./verbs.mjs";

// Strips the quoting a shell removes before it reads words.
const SHELL_QUOTING = /\\\n|\$(?=['"])|['"\\]/g;
const EXPECTED_FIELDS = ["session_id", "cwd", "tool_name", "permission_mode"];
const AGENT_PAIR = ["agent_id", "agent_type"];
const PROTECTED_CONFIGS = ["test-config.json", "git-config.json"];
const SETTINGS_FILES = ["settings.json", "settings.local.json"];
const RUNNER_AGENT = `${PREFIX}runner`;
const PB_COMMAND = `node ${shellWord(join(PLUGIN_ROOT, "cli", "pb.mjs"))}`;
// Each stop reason is spelled out, and a bare `stage stop` is not on the list.
const STAGE_STOPS = Object.keys(STAGE_STOP_REASONS).map((reason) => `stage stop ${reason}`);
const RUNNER_COMMANDS = [...VERB_CLASSES.runner.filter((verb) => verb !== "stage stop"), ...STAGE_STOPS, "test --full", "test --baseline"].map((args) => `${PB_COMMAND} ${args}`);
const CHECKPOINT_START = `${PB_COMMAND} checkpoint --step `;
const ROLLBACK_START = `${PB_COMMAND} rollback `;
const ARTIFACT_CHECK_START = `${PB_COMMAND} artifact check `;
const AUTO_ALLOW_REASON = "Runner CLI command, auto-allowed by the Pairing Buddy gate.";
const MAIN_AUTO_ALLOW_REASON = "Main-context CLI command, auto-allowed by the Pairing Buddy gate during a run.";
const NO_RUN_AUTO_ALLOW_REASON = "Main-context CLI command, auto-allowed by the Pairing Buddy gate with no run open.";
const PB_CALL = /(?<![\w.-])pb(?:\.mjs)?(?=\s+([\w.-]+)(?:\s+([\w.-]+))?)/g;
const POLICY_ENV = "PAIRINGBUDDY_GATE_POLICY";
const VERB_OWNERS = { runner: "the runner agent", main: "the main context" };

// Thrown inside updateLedger so that a deny leaves the ledger unwritten.
class Denied extends Error {
  gateDenial = true;
}

// ---------- platform drift ----------

const isFilledString = (value) => typeof value === "string" && value !== "";

function assertNoDrift(payload) {
  if (payload === null) throw new Denied("The hook payload is not a JSON object.");
  const missing = EXPECTED_FIELDS.filter((field) => !isFilledString(payload[field]));
  if (missing.length > 0) throw new Denied(`Platform drift: the hook payload has no ${missing.join(", ")}.`);
  const keys = Object.keys(payload).filter((key) => key.toLowerCase().includes("agent"));
  const unknown = keys.filter((key) => !AGENT_PAIR.includes(key));
  if (unknown.length > 0) throw new Denied(`Platform drift: unrecognised hook payload key ${unknown.join(", ")}.`);
  if (keys.length > 0 && !AGENT_PAIR.every((key) => isFilledString(payload[key]))) {
    throw new Denied(`Platform drift: ${AGENT_PAIR.join(" and ")} must appear together.`);
  }
}

// ---------- protected paths ----------

const isWithin = (path, dir) => path === dir || path.startsWith(`${dir}${sep}`);

// Any .claude/ counts, the user's own included: each one's settings can set a hook's environment. A file that does
// not exist yet keeps the letter case it was asked for, which a case-insensitive filesystem ignores.
const isClaudeSettings = (path) => basename(dirname(path)).toLowerCase() === ".claude" && SETTINGS_FILES.includes(basename(path).toLowerCase());

// The repo's git directories (a linked worktree's own and the common one), where HEAD, refs, config and hooks live. Any
// path with a .git segment counts too, which covers a nested repo and the `.git` file of a linked worktree.
function gitDirectories(root, canonicalPath) {
  const repo = findRepo(root);
  const dirs = repo?.gitDir == null ? [] : [repo.gitDir, commonDirectory(repo.gitDir)];
  return dirs.map((dir) => canonicalPath(dir));
}

const hasGitSegment = (path) => path.split(sep).includes(".git");

// Where the run stands, in the pane's words: a stage running, the run open between stages, or only the unit open.
function runMoment(runDir) {
  try {
    const ledger = JSON.parse(readFileSync(join(runDir, "task", "ledger.json"), "utf8"));
    return ledger.stage?.status === "active" ? "a stage of the run is going" : "the run is open between stages";
  } catch {
    return "the unit is open between runs";
  }
}

function assertNotProtected(root, targets, canonicalPath) {
  const stateDir = join(root, ".pairingbuddy");
  const runDir = join(stateDir, "run");
  const gitDirs = gitDirectories(root, canonicalPath);
  for (const target of targets) {
    if (hasGitSegment(target) || gitDirs.some((dir) => isWithin(target, dir))) {
      throw new Denied(`${target} is inside a git directory, which is denied during a run: HEAD, refs, config and hooks decide what a push or a branch switch does.`);
    }
    if (isWithin(target, runDir)) throw new Denied(`${target} is inside .pairingbuddy/run, which is denied during a run.`);
    if (isWithin(target, join(root, SHIM_DIR))) throw new Denied(`${target} holds the pb a human's typed line runs, so it cannot change during a run.`);
    const config = PROTECTED_CONFIGS.find((name) => target === join(stateDir, name));
    if (config !== undefined) throw new Denied(`${config} is pinned while ${runMoment(runDir)}, so it cannot be edited: ${target}. Propose the change instead, and do not ask the human to edit the file: pb config propose ${config} <key> <value> --reason <why>. pb checks it and prints the one line the human types to apply it.`);
    if (isClaudeSettings(target)) throw new Denied(`.claude/settings files can set the gate policy, so they cannot change during a run: ${target}.`);
    if (isWithin(target, canonicalPath(sessionsDirectory()))) throw new Denied(`${target} binds a session to its run, which is denied during a run.`);
  }
}

// ---------- confined agents ----------

const CONFINED_AGENTS = [`${PREFIX}lens`, `${PREFIX}refuter`, `${PREFIX}synthesizer`, `${PREFIX}course-checker`];

const CONFINED_TOOLS = ["Read", "Grep", "Glob"];

export function assertReadConfined(root, { payload, reads }, canonicalPath) {
  if (!CONFINED_AGENTS.includes(payload.agent_type)) return;
  if (payload.tool_name === "StructuredOutput") return; // the agents return their result through it
  if (!CONFINED_TOOLS.includes(payload.tool_name)) throw new Denied(`${payload.tool_name} is not a read tool: the confined agent ${payload.agent_type} may only use ${CONFINED_TOOLS.join(", ")}.`);
  const repo = findRepo(root);
  if (repo === null || repo === undefined) throw new Denied(`The repo toplevel of ${root} is unknown: the confined agent ${payload.agent_type} reads nothing when the boundary cannot be determined.`);
  const top = canonicalPath(repo.top);
  const outside = reads.find((path) => !isWithin(path, top));
  if (outside !== undefined) throw new Denied(`${outside} is outside the repo ${top}: the confined agent ${payload.agent_type} reads only inside the repo toplevel.`);
}

// ---------- plan checkboxes ----------

// Drops the boxes both sides share, so a moved line is no change. A title still on both sides then has a different
// tick, since the title is what names a task (D12). What is left pairs up in order, which lets a relabelled box
// keep its state; a box with no partner was deleted, or added if the new side has it.
function changesCheckbox(oldText, newText) {
  const added = checkboxes(newText);
  const removed = checkboxes(oldText).filter(({ ticked, label }) => {
    const index = added.findIndex((box) => box.ticked === ticked && box.label === label);
    if (index === -1) return true;
    added.splice(index, 1);
    return false;
  });
  if (removed.some(({ label }) => added.some((box) => box.label === label))) return true;
  return removed.some(({ ticked }, i) => added[i]?.ticked !== ticked) || added.slice(removed.length).some((box) => box.ticked);
}

function readPlanOrEmpty(path) {
  if (!existsSync(path)) return "";
  return readFileSync(path, "utf8");
}

function editedPlan({ file_path: path, old_string: oldString, new_string: newString, replace_all: replaceAll }, oldText) {
  if (typeof oldString !== "string" || typeof newString !== "string") throw new Denied(`Edit of the plan ${path} has no old_string and new_string to compare.`);
  if (!oldText.includes(oldString)) throw new Denied(`Edit of the plan ${path}: old_string is not in the file, so its checkbox changes cannot be compared.`);
  return replaceAll ? oldText.split(oldString).join(newString) : oldText.replace(oldString, () => newString);
}

function writtenPlan({ file_path: path, content }) {
  if (typeof content !== "string") throw new Denied(`Write of the plan ${path} has no content to compare.`);
  return content;
}

function checkPlanChange({ root, ledger, targets, canonicalPath, payload }, planAfter) {
  if (ledger.plan.path === "") return;
  const plan = canonicalPath(resolve(root, ledger.plan.path));
  if (!targets.includes(plan)) return;
  const oldText = readPlanOrEmpty(plan);
  if (changesCheckbox(oldText, planAfter(payload.tool_input, oldText))) {
    throw new Denied(`Plan checkbox changes are denied during a run: ${ledger.plan.path}. Only pb task end sets a checkbox.`);
  }
}

// ---------- gate policy ----------

// The env var is read here and never by the CLI, because a Bash call's environment does not reach a hook. Claude's
// settings files do set it, so the Write tools cannot touch them during a run. Section 8 accepts a Bash edit of one.
function observedPolicy({ permission_mode: mode }) {
  return process.env[POLICY_ENV] === "auto" ? { mode: "auto", source: POLICY_ENV } : { mode, source: "permission_mode" };
}

const speaksForRun = ({ owner }, { agent_id: agentId, session_id: sessionId }) =>
  agentId === undefined && (owner.sessionId === null || owner.sessionId === sessionId);

function withPolicy(ledger, payload) {
  const policy = observedPolicy(payload);
  const unchanged = policy.mode === ledger.policy.mode && policy.source === ledger.policy.source;
  return unchanged || !speaksForRun(ledger, payload) ? ledger : { ...ledger, policy };
}

const LAST_SEEN_REFRESH_MS = 60_000;

// A missing lastSeen counts as stale (see ownerAgeMs), so it refreshes.
const isStale = (lastSeen) => ownerAgeMs(lastSeen) > LAST_SEEN_REFRESH_MS;

function withOwner(ledger, { agent_id: agentId, session_id: sessionId }) {
  if (agentId !== undefined) return ledger;
  const { owner } = ledger;
  const claims = owner.sessionId === null;
  const refreshes = owner.sessionId === sessionId && isStale(owner.lastSeen);
  return claims || refreshes ? { ...ledger, owner: { sessionId, lastSeen: new Date().toISOString() } } : ledger;
}

const withSession = (ledger, payload) => withPolicy(withOwner(ledger, payload), payload);

// Reads first, so that a call with nothing new costs no write.
function recordSession(ledgerPath, ledger, payload) {
  if (withSession(ledger, payload) !== ledger) updateLedger(ledgerPath, (current) => withSession(current, payload));
}

function readableLedger(ledgerPath) {
  try {
    return existsSync(ledgerPath) ? readLedger(ledgerPath) : null;
  } catch {
    return null;
  }
}

const invokesGateEval = ({ tool_name: tool, tool_input: toolInput }) => tool === "Bash" && pbInvocations(toolInput.command).some((words) => matchVerb(words) === "gate eval");

// A ledger problem must not take these tools away from the recovery route, and the CLI refuses a broken ledger with
// its own error. A failed write only matters when gate eval would decide on a policy this call failed to record; a
// failed owner or lastSeen write is harmless.
function recordSessionIfPossible(ledgerPath, payload) {
  const ledger = readableLedger(ledgerPath);
  if (ledger === null) return;
  try {
    recordSession(ledgerPath, ledger, payload);
  } catch (e) {
    const policyChanged = withPolicy(ledger, payload) !== ledger;
    if (invokesGateEval(payload) && policyChanged) throw new Denied(`The gate policy could not be recorded, so pb gate eval would decide on a stale mode. Try again: ${e.message}`);
  }
}

// ---------- Workflow ----------

// A stage reached any way but by its pairingbuddy: name. The tap would not recognise it, so it would run with no runId.
function misnamedStage(toolInput, scripts, graph) {
  if (graph.stages.includes(toolInput.name)) return toolInput.name;
  if (scripts.length === 0) return undefined;
  return graph.stages.find((stage) => matchesBundle(stage, scripts));
}

// What the stage's own script refuses. It would refuse after this gate marked it active, stranding it, so it stops here.
const isMissing = (value) => value === undefined || value === null || value === "";

const PLACEHOLDER = /^\s*<[^<>]*>\s*$/;
const isPlaceholder = (task) => PLACEHOLDER.test(typeof task === "object" ? task.description : task);
const taskForm = (task) => (task === "" ? "an object with a description" : JSON.stringify({ description: task }));

// A symlinked spelling of the plugin root is the same root; a path that cannot be resolved compares as written.
const realOrSelf = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
const isPluginRoot = (given) => given === PLUGIN_ROOT || (typeof given === "string" && realOrSelf(given) === realOrSelf(PLUGIN_ROOT));

const pluginRootDenial = (called, given) => `Wrong pluginRoot for ${called}: got ${JSON.stringify(given)}. Use pluginRoot ${PLUGIN_ROOT}.`;

const attemptDenial = (called, given, advice) => `Wrong attempt for ${called}: got ${JSON.stringify(given)}. ${advice}`;

const redoRemedy = (called) => `Redo instead: pb stage fail, then start ${called} by name at the next attempt.`;

function argsDenial(called, attempt, { args }, task) {
  if (args?.attempt !== attempt) return attemptDenial(called, args?.attempt, `Use attempt ${attempt}.`);
  if (!isPluginRoot(args?.pluginRoot)) return pluginRootDenial(called, args?.pluginRoot);
  if (isMissing(args?.task)) return `Missing task for ${called}: got ${JSON.stringify(args?.task)}. Pass the task as args.task, as ${taskForm(task)}.`;
  if (isPlaceholder(args.task)) return `Placeholder task for ${called}: got ${JSON.stringify(args.task)}. Pass the task as args.task, as ${taskForm(task)}.`;
  return null;
}

function activeDenial(stage, ledger) {
  const { name } = ledger.stage;
  const called = workflowName(stage);
  const wait = `Stage ${name} is still running. Wait for it to finish before starting ${called}. If it is stuck, the human clears it with pb stage fail.`;
  if (!isStageUnstarted(ledger)) return wait;
  const seconds = startLeaseSecondsLeft(ledger.stage, Date.now());
  if (seconds > 0) return `${wait} It has no recorded run yet: ${seconds} seconds remain on its start lease. If its Workflow call was declined or failed before it ran, pb stage release frees the start now: then start ${workflowName(name)} again.`;
  if (name === stage) return null;
  return `Stage ${name} has no recorded run, so it may never have started. Start ${workflowName(name)} again before starting ${called}.`;
}

// The real next step when a human's answer has halted the run, or null.
function answeredStep(ledger, { gates, root }) {
  const gate = answeredGate(gates, ledger);
  if (gate === undefined) return null;
  const stopped = ledger.stop === null ? "" : ` The run stopped: ${ledger.stop.reason}.`;
  const typed = `${humanCommand(root, `approve ${gate.name}`)} at the prompt`;
  if (gate.answer === "stop") return `Gate ${gate.name} was answered stop.${stopped} Only the human can go on from here: if they say they want to, run pb gate eval, which asks them in the session; if it cannot be asked, they type ${typed}.`;
  return `Gate ${gate.name} was answered ${gate.answer}.${stopped} Only the human can go on from here: ask them to type ${typed}.`;
}

function stageDenial(stage, ledger, graph, toolInput, scripts) {
  const called = workflowName(stage);
  if (isStageActive(ledger)) {
    const activeProblem = activeDenial(stage, ledger);
    if (activeProblem) return activeProblem;
  }
  const halted = answeredStep(ledger, graph);
  if (halted) return `Stage order: ${called} cannot start now. ${halted}`;
  const next = nextStage(graph, ledger);
  if (next === undefined) return `Stage order: ${called} cannot start now. All stages for ${graph.taskType} are done.`;
  if (stage !== next) return `Stage order: ${called} cannot start now. The next stage is ${workflowName(next)}.`;
  const gate = blockingGate(graph.gates, ledger);
  if (gate !== undefined) return `Stage order: ${called} cannot start now. Gate ${gate.name} has not passed: run pb gate eval, and a human must approve it if it asks.`;
  if (!existsSync(bundlePath(stage))) return `Cannot start ${called}: its built bundle ${bundlePath(stage)} is missing.`;
  const argsProblem = argsDenial(called, nextAttempt(ledger, stage), toolInput, ledger.task);
  if (argsProblem) return argsProblem;
  return scriptDenial(stage, called, scripts);
}

function scriptDenial(stage, called, scripts) {
  if (scripts.length > 0 && !matchesBundle(stage, scripts)) {
    return `Script for ${called} does not match the built bundle ${bundlePath(stage)}. Call ${called} by name with no script.`;
  }
  return null;
}

// An allowed start begins its attempt from the last commit (shared-node/attempt-start.mjs): what the run left uncommitted
// is put away and only committed cycle records carry over, in the same locked write that marks the stage. A start the
// gate refuses touches nothing.
function startStage(ledgerPath, stage, graph, payload, scripts) {
  const { tool_input: toolInput } = payload;
  updateLedger(ledgerPath, (ledger) => {
    const reason = stageDenial(stage, ledger, graph, toolInput, scripts);
    if (reason) throw new Denied(reason);
    const attempt = toolInput.args.attempt;
    let clean;
    try {
      clean = cleanAttemptLedger(graph.root, ledger, { stage, attempt });
    } catch (e) {
      throw new Denied(`Cannot start ${workflowName(stage)} from the last commit: pb could not put away what the run left uncommitted (${e.message}). Run git status, then pb status, and report it to the human.`);
    }
    return { ...withSession(clean, payload), stage: { name: stage, status: "active", runId: null, attempt, scriptHash: bundleHash(stage), startedAt: new Date().toISOString() } };
  });
}

// The reason a resume is refused, or null. The checks run in order, so a stop wins over every run, attempt and bundle check.
function resumeDenial(stage, ledger, toolInput, scripts) {
  const called = workflowName(stage);
  const { args } = toolInput;
  if (!isStageActive(ledger)) {
    return `${called} is not active, so there is no run to resume. Run pb status for the next step.`;
  }
  if (stage !== ledger.stage.name) {
    return `${called} is not the active stage, so it cannot be resumed. The active stage is ${workflowName(ledger.stage.name)}: resume that one, or run pb status for the next step.`;
  }
  if (ledger.stop !== null) {
    return `The run has stopped: ${ledger.stop.reason}. Nothing skips a stop, so ${called} cannot be resumed. Run pb status and report it to the human, then wait: do not try to fix pb or start an agent to fix it.`;
  }
  if (ledger.stage.runId === null) {
    return `${called} has no recorded run, so there is no run to resume. Start it by name at attempt ${ledger.stage.attempt} instead.`;
  }
  if (toolInput.resumeFromRunId !== ledger.stage.runId) {
    return `Resume of ${called} does not match the recorded run. ${redoRemedy(called)}`;
  }
  if (args?.attempt !== ledger.stage.attempt) return attemptDenial(called, args?.attempt, `Resume at attempt ${ledger.stage.attempt}.`);
  if (!isPluginRoot(args?.pluginRoot)) return pluginRootDenial(called, args?.pluginRoot);
  const scriptReason = scriptDenial(stage, called, scripts);
  if (scriptReason) return scriptReason;
  if (ledger.stage.scriptHash == null) return `${called}'s start recorded no script hash, so its run cannot be resumed. ${redoRemedy(called)}`;
  if (bundleHash(stage) !== ledger.stage.scriptHash) return `${called}'s bundle changed since the stage started, so its run cannot be resumed. ${redoRemedy(called)}`;
  return null;
}

// A resume never reaches startStage, so it can never reset the stage.
function resumeStage(ledgerPath, stage, payload, scripts) {
  const { tool_input: toolInput } = payload;
  const reason = resumeDenial(stage, readLedger(ledgerPath), toolInput, scripts);
  if (reason) throw new Denied(reason);
}

function runPosition(ledger, graph) {
  if (isStageActive(ledger)) return `Stage ${ledger.stage.name} is still running.`;
  const halted = answeredStep(ledger, graph);
  if (halted) return halted;
  const next = nextStage(graph, ledger);
  if (next === undefined) return `All stages for ${graph.taskType} are done.`;
  return `The next stage is ${workflowName(next)}: call it by name.`;
}

function checkWorkflow({ ledgerPath, ledger, graph, payload }) {
  const { tool_input: toolInput, cwd } = payload;
  const scripts = suppliedScripts(toolInput, cwd);
  const stage = calledStage(toolInput);
  if (stage !== undefined) {
    if (toolInput.resumeFromRunId !== undefined) {
      resumeStage(ledgerPath, stage, payload, scripts);
      return;
    }
    startStage(ledgerPath, stage, graph, payload, scripts);
    return;
  }
  const misnamed = misnamedStage(toolInput, scripts, graph);
  if (misnamed !== undefined) {
    throw new Denied(`Stage ${misnamed} cannot run under another name or none. Call ${workflowName(misnamed)} by name.`);
  }
  if (scripts.includes(null)) throw new Denied(`Script file ${toolInput.scriptPath} could not be read. ${runPosition(ledger, graph)}`);
  if (scripts.some((script) => script.includes(PREFIX))) {
    throw new Denied(`Inline script containing ${PREFIX} is denied. ${runPosition(ledger, graph)}`);
  }
}

// ---------- Agent ----------

function agentDenial(agent, ledger, graph) {
  if (isStageActive(ledger)) {
    const { name } = ledger.stage;
    return `Direct Agent call for ${agent} is denied during stage ${name}. Start the workflow ${workflowName(name)} instead.`;
  }
  const next = nextStage(graph, ledger);
  const remedy = next === undefined ? `All stages for ${graph.taskType} are done.` : `Start the workflow ${workflowName(next)} instead.`;
  return `Direct Agent call for ${agent} is denied during this run. ${answeredStep(ledger, graph) ?? remedy}`;
}

function checkAgent({ ledger, graph, payload: { agent_id: agentId, tool_input: toolInput } }) {
  const agent = toolInput.subagent_type;
  if (agentId !== undefined || typeof agent !== "string") return;
  const bare = agent.startsWith(PREFIX) ? agent.slice(PREFIX.length) : agent;
  if (!pipelineAgents(PLUGIN_ROOT).has(bare)) return;
  throw new Denied(agentDenial(agent, ledger, graph));
}

// ---------- Bash ----------

// The words after each pb in the text, wherever it sits, a mere mention included: conservative for the pb human rule.
// With the quoting gone a quoted word reads like a plain one. This sees only the text: a script file hides its calls.
function pbMentions(command) {
  return [...command.replace(SHELL_QUOTING, "").matchAll(PB_CALL)].map(([, verb, argument]) => [verb, argument].filter(Boolean));
}

const callerClass = (agentType) => {
  if (agentType === undefined) return "main";
  return agentType === RUNNER_AGENT ? "runner" : "subagent";
};

// A unit run has unit.json; any other run state is a run.
const runStateOf = (root) => (existsSync(join(root, ".pairingbuddy", "run", "unit.json")) ? "unit" : "run");

// Either agent key marks a subagent: platform drift is denied before this, and a lone key must not pass as the main context.
const isSubagentCall = ({ agent_id: agentId, agent_type: agentType }) => agentId !== undefined || agentType !== undefined;

function checkBash(payload, _ledgerPath, root) {
  const { tool_input: toolInput, agent_type: agentType } = payload;
  const command = toolInput?.command;
  if (!isFilledString(command)) throw new Denied("Bash call has no usable command.");
  if (pbMentions(command).some(([word]) => word === "human")) {
    throw new Denied("pb human commands are for the human alone. Ask the human to type the command, with its leading !, at the prompt: a pasted ! line reaches the model.");
  }
  const caller = callerClass(agentType);
  const wrongVerb = pbInvocations(command).map(matchVerb).find((verb) => verb !== undefined && classOf(verb) !== caller);
  if (wrongVerb !== undefined) {
    throw new Denied(`pb ${wrongVerb} belongs to ${VERB_OWNERS[classOf(wrongVerb)]}, so this caller cannot run it.`);
  }
  if (disguisesPb(command)) {
    throw new Denied("pb takes literal words: nothing a shell expands ($, a backtick, {, a backslash, ?, *, [) may follow its name, xargs may not feed it, and pb.mjs takes no other letter case. Put a value with such characters, a template's {braces} included, in single quotes: the shell leaves it as typed.");
  }
  if (pbWithEnvironment(command)) {
    throw new Denied("pb takes no environment of its own: an assignment before it, or the env command, could change what its tests run or skip a commit hook. Run it exactly as given.");
  }
  // The permission mode never lifts D17: nothing here reads it.
  const d17Reason = d17Denial({ command, cwd: payload.cwd, runState: runStateOf(root), isSubagent: isSubagentCall(payload) });
  if (d17Reason !== null) throw new Denied(d17Reason);
}

// ---------- AskUserQuestion ----------

// A question with the pending gate's text or header is that gate's question, so it must be the one asked, exactly.
const asksGate = (asked, question) => question?.question === asked.question || question?.header === asked.header;

const SESSION_ASKS = "Under auto mode nobody is asked while a run or unit is open: only the question pb gate eval gives reaches the human. Set a doubt aside with pb question add --text '<your question, with no single quote>' and go on; a skill with a no-human path takes it.";

// Under auto, or claude -p, the human chose not to be stopped mid-run.
const noHumanAsked = (payload) => observedPolicy(payload).mode === "auto" || process.env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli";

function checkQuestion(payload, ledgerPath) {
  const { tool_input: toolInput } = payload;
  if (toolInput?.answers !== undefined) throw new Denied("AskUserQuestion cannot carry its own answers: only a human answers a question.");
  const ledger = readableLedger(ledgerPath);
  const asked = pendingQuestion(ledger);
  const questions = toolInput?.questions;
  const asksTheGate = asked !== null && Array.isArray(questions) && questions.some((question) => asksGate(asked, question));
  if (!asksTheGate) {
    // The main context's own question, with a run or unit open and nothing waiting on the human: under auto it goes to the
    // unit's questions, not the human. A ledger that cannot be read keeps to its recovery route, so nothing is denied then.
    const waiting = ledger === null ? existsSync(ledgerPath) : ledger.needsHuman !== null;
    if (!waiting && !isSubagentCall(payload) && noHumanAsked(payload)) throw new Denied(SESSION_ASKS);
    return;
  }
  if (!isGateQuestionCall(asked, questions)) {
    throw new Denied(`The waiting gate takes one question, exactly as pb gate eval gave it, with nothing else in the call: ${JSON.stringify(asked)}`);
  }
}

// One space between words, and a key cannot hold shell syntax, so an exact match on the shape leaves nothing to expand.
function isCheckpointCommand(command) {
  if (!command.startsWith(CHECKPOINT_START)) return false;
  const words = command.slice(CHECKPOINT_START.length).split(" ");
  return words.length === 3 && words[1] === "--from" && isCheckpointCall(words[0], words[2]) && keyFitsStep(words[0], words[2]);
}

const isArtifactCheckCommand = (command) => command.startsWith(ARTIFACT_CHECK_START) && isKey(command.slice(ARTIFACT_CHECK_START.length));

// A rollback names the fix key it undoes; one space between words and a parsed key leave no shell syntax to expand.
function isRollbackCommand(command) {
  if (!command.startsWith(ROLLBACK_START)) return false;
  const parsed = parseRollbackArgs(command.slice(ROLLBACK_START.length).split(" "));
  return parsed !== null && parseKey(parsed.key).role === "fix";
}

// A stage's command ends in the call key pb keeps its words under (shared-node/call-results.mjs); the command is judged without it.
function isRunnerCommand({ tool_name: tool, agent_type: agentType, tool_input: toolInput }) {
  if (tool !== "Bash" || agentType !== RUNNER_AGENT || typeof toolInput?.command !== "string") return false;
  const command = withoutCall(toolInput.command);
  return RUNNER_COMMANDS.includes(command) || isCheckpointCommand(command) || isArtifactCheckCommand(command) || isRollbackCommand(command);
}

// The main verbs that push or edit a pull request keep their permission prompt, so the human sees the one call that reaches out.
const MAIN_AUTO_VERBS = VERB_CLASSES.main.filter((verb) => !["publish", "pr refresh"].includes(verb));
const PB_START = `${PB_COMMAND} `;

// A word a shell reads as itself: no quoting, redirect, operator, expansion or whitespace.
const PLAIN_WORD = /^[A-Za-z0-9_][A-Za-z0-9_.\/:=@+,-]*$|^--?[A-Za-z0-9][A-Za-z0-9_.\/:=@+,-]*$/;

// The main context's own pb command, by itself: this plugin's CLI, one of the verbs, plain words one space apart.
function isMainCommand({ tool_name: tool, tool_input: toolInput, ...payload }, verbs = MAIN_AUTO_VERBS) {
  if (tool !== "Bash" || isSubagentCall(payload) || typeof toolInput?.command !== "string" || !toolInput.command.startsWith(PB_START)) return false;
  const rest = toolInput.command.slice(PB_START.length);
  if (QUOTED_QUESTION.test(rest)) return verbs.includes("question add");
  if (QUOTED_PROPOSAL.test(rest)) return verbs.includes("config propose");
  const words = rest.split(" ");
  return words.every((word) => PLAIN_WORD.test(word)) && (verbs.includes(matchVerb(words)) || isHelpLine(words));
}

// pb question add's doubt is free words, so it alone may end in one single-quoted argument with no quote inside, which the
// shell takes literally: nothing in it runs. --same-as <n> or --new may come first, once pb named a likely repeat.
const QUOTED_QUESTION = /^question add (?:--same-as \d+ |--new )?--text '[^'\n]+'$/;

// pb config propose's value and reason are free text too, a template's braces included: plain file and key words, then one
// single-quoted value and one single-quoted reason, each with no quote inside.
const QUOTED_PROPOSAL = /^config propose (?:test|git)-config\.json [A-Za-z0-9_.]+ '[^'\n]*' --reason '[^'\n]+'$/;

// Before a run exists the main context starts or inspects one with these, so they need no prompt either.
const NO_RUN_VERBS = ["status", "unit open", "unit status", "unit rebase", "run open", "plan next", "question settle", "question add", "guidance record"];

// With no run open, the reason to allow the main context's exact pb command, or null.
export const noRunAllowReason = (payload) => (isMainCommand(payload, NO_RUN_VERBS) ? NO_RUN_AUTO_ALLOW_REASON : null);

// ---------- entry ----------

const LEDGER_CHECKS = {
  Workflow: checkWorkflow,
  Agent: checkAgent,
  Write: (context) => checkPlanChange(context, writtenPlan),
  Edit: (context) => checkPlanChange(context, editedPlan),
};

const NO_LEDGER_CHECKS = { Bash: checkBash, AskUserQuestion: checkQuestion };

function checkLedgerRun(root, { payload, targets, canonicalPath }) {
  const ledgerPath = join(root, ".pairingbuddy", "run", "task", "ledger.json");
  // Before the ledger: a unit run has none, and a ledger problem must not take these from the recovery route.
  if (Object.hasOwn(NO_LEDGER_CHECKS, payload.tool_name)) {
    NO_LEDGER_CHECKS[payload.tool_name](payload, ledgerPath, root);
    recordSessionIfPossible(ledgerPath, payload);
    return;
  }
  // A read tool is held only to the confinement checkRun ran, so a broken ledger never takes Read from the main context.
  if (CONFINED_TOOLS.includes(payload.tool_name)) return;
  if (!existsSync(ledgerPath)) return;
  const ledger = readLedger(ledgerPath);
  const contract = loadStages(PLUGIN_ROOT);
  const graph = { ...graphFor(contract, ledger.taskType), gates: gatesFor(contract, ledger.taskType), root };
  if (Object.hasOwn(LEDGER_CHECKS, payload.tool_name)) {
    LEDGER_CHECKS[payload.tool_name]({ root, ledgerPath, ledger, graph, payload, targets, canonicalPath });
  }
  // A Workflow records with its stage start, and any other workflow leaves the run untouched.
  if (payload.tool_name !== "Workflow") recordSession(ledgerPath, ledger, payload);
}

// The open unit's worktree when it is a folder apart from the run root, else null. A missing or unreadable unit.json
// means no known worktree, so the root-write rule does not apply and ordinary calls are not denied by a broken file.
function unitWorktree(root) {
  const unitPath = join(root, ".pairingbuddy", "run", "unit.json");
  if (!existsSync(unitPath)) return null;
  let worktree;
  try {
    ({ worktree } = JSON.parse(readFileSync(unitPath, "utf8")));
  } catch {
    return null;
  }
  return isFilledString(worktree) && worktree !== root ? worktree : null;
}

// The files a Bash command writes, as shell-writes.mjs reads them, canonicalised the way Write and Edit targets are.
// link says the command acts on the name itself, so only its folder is resolved.
function bashTargets(command, cwd, canonicalPath) {
  return writtenPaths(command, cwd).map(({ path, link }) => {
    try {
      return link ? join(canonicalPath(dirname(path)), basename(path)) : canonicalPath(path);
    } catch {
      // A path that cannot be resolved compares as written.
      return path;
    }
  });
}

// What each tool writes to: Write and Edit name their targets, and a Bash command's are read out of its text.
const ROOT_WRITE_TARGETS = {
  Write: ({ targets }) => targets,
  Edit: ({ targets }) => targets,
  Bash: ({ payload, canonicalPath }) => bashTargets(payload.tool_input?.command ?? "", payload.cwd, canonicalPath),
};

// The run's plan file as the ledger names it, or null when there is no ledger, no plan or the ledger cannot be read.
// Unlike unitWorktree, an unreadable ledger does not deny: null only drops the plan exemption, so the root-write rule
// stays on and the call errs toward denial.
function planFileOf(root, canonicalPath) {
  try {
    const { plan } = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
    return isFilledString(plan?.path) ? canonicalPath(resolve(root, plan.path)) : null;
  } catch {
    // Missing or malformed ledger: no plan exemption, which only makes the rule stricter.
    return null;
  }
}

// A Write, Edit or Bash write aimed at the root checkout, outside .pairingbuddy/ and the plan file, goes to the unit's worktree instead.
function assertNotRootWrite(root, context) {
  const { payload } = context;
  if (!Object.hasOwn(ROOT_WRITE_TARGETS, payload.tool_name)) return;
  const worktree = unitWorktree(root);
  if (worktree === null) return;
  const stateDir = join(root, ".pairingbuddy");
  const plan = planFileOf(root, context.canonicalPath);
  const aimedAt = ROOT_WRITE_TARGETS[payload.tool_name](context);
  const aimed = aimedAt.find((target) => isWithin(target, root) && !isWithin(target, stateDir) && !isWithin(target, worktree) && target !== plan);
  if (aimed !== undefined) throw new Denied(`${aimed} is in the root checkout, which is denied during a run. Write in the unit's worktree instead: ${join(worktree, relative(root, aimed))}.`);
}

function checkRun(root, context) {
  assertNotProtected(root, context.targets, context.canonicalPath);
  assertNotRootWrite(root, context);
  assertReadConfined(root, context, context.canonicalPath);
  try {
    checkLedgerRun(root, context);
  } catch (e) {
    if (e instanceof LedgerShaMismatch) throw new Denied(shaMismatchRemedy(e.message, root));
    throw e;
  }
}

// Returns the reason for an explicit allow, or null to add no decision. sessionRoot is the run the session's own
// position gave, cwd or pointer; a run reached only through a target path does not bind it.
export function checkCall({ runRoots, sessionRoot, payload, targets, reads = [], canonicalPath }) {
  assertNoDrift(payload);
  if (sessionRoot !== null && payload.agent_id === undefined) bindSession(payload.session_id, sessionRoot);
  for (const root of runRoots) checkRun(root, { payload, targets, reads, canonicalPath });
  if (isRunnerCommand(payload)) return AUTO_ALLOW_REASON;
  return isMainCommand(payload) ? MAIN_AUTO_ALLOW_REASON : null;
}
