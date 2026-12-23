// Gate rules: what hooks/gate.mjs enforces once it has found run state. Every problem is thrown:
// a Denied carries the reason meant for the caller, and any other error also denies.
// Node built-ins only.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";

import { STALL_AFTER } from "./auto-route.mjs";
import { withoutCall } from "./call-results.mjs";
import { isCheckpointCall, isKey, keyFitsStep, parseRollbackArgs } from "./checkpoint.mjs";
import { KEY_TOKEN, parseKey } from "./keys.mjs";
import { answeredGate, gatesFor, isGateQuestionCall, pendingQuestion } from "./gates.mjs";
import { LedgerShaMismatch, ownerAgeMs, readLedger, updateLedger } from "./ledger.mjs";
import { d17Denial } from "./d17.mjs";
import { sessionProcess } from "./owner-process.mjs";
import { readPause } from "./pause.mjs";
import { driftAsk } from "./build-drift.mjs";
import { pbBuild } from "./pb-build.mjs";
import { noteBuildDrift } from "./session-build.mjs";
import { commonDirectory, findRepo } from "./git-files.mjs";
import { checkboxes } from "./plan-boxes.mjs";
import { runsUnreadCode, writtenPaths } from "./shell-writes.mjs";
import { configFileOf, planFileOf } from "./plan-store.mjs";
import { bindSession, sessionsDirectory } from "./run-root.mjs";
import { PLUGIN_ROOT, PREFIX, bundleHash, bundlePath, calledStage, matchesBundle, suppliedScripts, workflowName } from "./stage-calls.mjs";
import { graphFor, isStageActive, isStageUnstarted, loadStages, nextAttempt, nextStage, pipelineAgents, startLeaseSecondsLeft } from "./stages.mjs";
import { disguisesPb, pbInvocations, pbWithEnvironment } from "./shell-calls.mjs";
import { FILE_FORMS, INPUT_DIR, literalWordsDenial } from "./file-forms.mjs";
import { shellWord } from "./shell-word.mjs";
import { STAGE_STOP_REASONS } from "./stop-codes.mjs";
import { cleanAttemptLedger } from "./attempt-start.mjs";
import { readStageInputs } from "./stage-inputs.mjs";
import { taskText } from "./run-task.mjs";
import { nextStart } from "./next-start.mjs";
import { SHIM_DIR, VERB_CLASSES, classOf, humanCommand, isHelpLine, matchVerb, shaMismatchRemedy } from "./verbs.mjs";

// Strips the quoting a shell removes before it reads words.
const SHELL_QUOTING = /\\\n|\$(?=['"])|['"\\]/g;
// A payload with no permission_mode reads as a human present (observedPolicy); unknown keys are ignored.
const EXPECTED_FIELDS = ["session_id", "cwd", "tool_name"];
const AGENT_PAIR = ["agent_id", "agent_type"];
const PROTECTED_CONFIGS = ["test-config.json", "git-config.json"];
const SETTINGS_FILES = ["settings.json", "settings.local.json"];
const RUNNER_AGENT = `${PREFIX}runner`;
const PB_COMMAND = `node ${shellWord(join(PLUGIN_ROOT, "cli", "pb.mjs"))}`;
// Each stop reason is spelled out, and a bare `stage stop` is not on the list.
const STAGE_STOPS = Object.keys(STAGE_STOP_REASONS).map((reason) => `stage stop ${reason}`);
// A runner verb that no stage runs bare is allowed only in the shapes below, never as the bare word: a stage hands the
// runner exactly these forms (tests/js/runner-command-forms.test.mjs reads them from the stages).
const RUNNER_VERBS_WITH_ARGS = ["test", "checkpoint", "stage stop", "tdd carry", "tdd skip", "artifact check", "rollback"];
const RUNNER_COMMANDS = [...VERB_CLASSES.runner.filter((verb) => !RUNNER_VERBS_WITH_ARGS.includes(verb)), ...STAGE_STOPS, "test --full", "test --baseline"].map((args) => `${PB_COMMAND} ${args}`);
// The commands that take one test id, checked as pb checks it (KEY_TOKEN), so a word with shell syntax never matches.
const ONE_TEST_ID_STARTS = ["tdd skip ", "snapshot --cycle "].map((args) => `${PB_COMMAND} ${args}`);
const CHECKPOINT_START = `${PB_COMMAND} checkpoint --step `;
const ROLLBACK_START = `${PB_COMMAND} rollback `;
const ARTIFACT_CHECK_START = `${PB_COMMAND} artifact check `;
const AUTO_ALLOW_REASON = "Runner CLI command, auto-allowed by the Pairing Buddy gate.";
const MAIN_AUTO_ALLOW_REASON = "Main-context CLI command, auto-allowed by the Pairing Buddy gate during a run.";
const noHumanAnswers = (payload) => payload?.permission_mode === "auto" || process.env.PAIRINGBUDDY_GATE_POLICY === "auto" || process.env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli";
const STAGE_START_ALLOW_REASON = "Pairing Buddy stage start that passed the stage-order checks, auto-allowed by the Pairing Buddy gate.";
const STAGE_START_ASK_REASON = "Pairing Buddy stage start that passed the stage-order checks: the stage reads its args from the run's records.";
const SUBAGENT_AUTO_ALLOW_REASON = "Planning agent CLI command, auto-allowed by the Pairing Buddy gate.";
const NO_RUN_AUTO_ALLOW_REASON ="Main-context CLI command, auto-allowed by the Pairing Buddy gate with no run open.";
const PB_CALL = /(?<![\w.-])pb(?:\.mjs)?(?=\s+([\w.-]+)(?:\s+([\w.-]+))?)/g;
const POLICY_ENV = "PAIRINGBUDDY_GATE_POLICY";
const VERB_OWNERS = { runner: "the runner agent", main: "the main context", subagent: "a planning agent" };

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
  if (AGENT_PAIR.some((key) => key in payload) && !AGENT_PAIR.every((key) => isFilledString(payload[key]))) {
    throw new Denied(`Platform drift: ${AGENT_PAIR.join(" and ")} must appear together.`);
  }
}

// ---------- protected paths ----------

const isWithin = (path, dir) => path === dir || path.startsWith(`${dir}${sep}`);

// Any .claude/ counts, the user's own included: each one's settings can set a hook's environment. A file that does
// not exist yet keeps the letter case it was asked for, which a case-insensitive filesystem ignores.
const isClaudeSettings = (path) => basename(dirname(path)).toLowerCase() === ".claude" && SETTINGS_FILES.includes(basename(path).toLowerCase());

// What a call writes, for the one protected-path rule: the Write tools' resolved targets, the paths a Bash command's text
// writes (shared-node/shell-writes.mjs), or "unknown" when the command runs code whose writes pb cannot read.
function writesOf(payload, targets, canonicalPath) {
  const command = payload.tool_input?.command;
  if (payload.tool_name !== "Bash" || typeof command !== "string") return targets;
  return runsUnreadCode(command) ? "unknown" : writtenPaths(command, payload.cwd).map(({ path, link }) => (link ? join(canonicalPath(dirname(path)), basename(path)) : canonicalPath(path)));
}

const asText = (name) => new RegExp(`(?<![\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);

// pb's records and git's: where each is, how a command's text names it, and the reason with the route to use, or null.
function protectedPlaces(root, canonicalPath, payload) {
  const stateDir = join(root, ".pairingbuddy");
  const [runDir, inputDir] = [join(stateDir, "run"), join(root, INPUT_DIR)];
  // A worktree's own git directory and the common one, and any .git segment: a nested repo, a linked worktree's `.git` file.
  const repo = findRepo(root);
  const gitDirs = (repo?.gitDir == null ? [] : [repo.gitDir, commonDirectory(repo.gitDir)]).map((dir) => canonicalPath(dir));
  const ledger = readableLedger(join(runDir, "task", "ledger.json"));
  const plan = ledger === null || ledger.plan.path === "" ? null : canonicalPath(planFileOf(root, ledger.plan.path));
  const moment = ledger === null ? "the unit is open between runs" : ledger.stage?.status === "active" ? "a stage of the run is going" : "the run is open between stages";
  return [
    { holds: (target) => target.split(sep).includes(".git") || gitDirs.some((dir) => isWithin(target, dir)), reason: (target) => `${target} is inside a git directory, which is denied during a run: HEAD, refs, config and hooks decide what a push or a branch switch does.` },
    // A file in the input folder holds a value a verb's file form reads (shared-node/file-forms.mjs), read only when named.
    { name: /\.pairingbuddy\/run(?!\/input\/)/, holds: (target) => isWithin(target, runDir) && (target === inputDir || !isWithin(target, inputDir)), reason: (target) => `${target} is inside .pairingbuddy/run, which only pb writes during a run: make the change with its pb verb (pb status --action names the next step), or write a verb's value file under ${INPUT_DIR}/.` },
    { name: /\.pairingbuddy\/bin/, holds: (target) => isWithin(target, join(root, SHIM_DIR)), reason: (target) => `${target} holds the pb a human's typed line runs, so it cannot change during a run.` },
    ...PROTECTED_CONFIGS.map((config) => ({
      name: asText(config),
      holds: (target) => target === join(stateDir, config) || target === canonicalPath(configFileOf(root, config)),
      reason: (target) => `${config} is pinned while ${moment}, so it cannot be edited: ${target}. Propose the change instead, and do not ask the human to edit the file: pb config propose ${config} <key> <value> --reason <why>, or for a structured value (a JSON list or object) write it with the Write tool under ${INPUT_DIR}/ and pass --value-file <path> in place of <value>. pb checks it and prints the one line the human types to apply it.`,
    })),
    { name: /\.claude\/settings/, holds: isClaudeSettings, reason: (target) => `.claude/settings files can set the gate policy, so they cannot change during a run: ${target}.` },
    { holds: (target) => isWithin(target, canonicalPath(sessionsDirectory())), reason: (target) => `${target} binds a session to its run, which is denied during a run.` },
    ...(plan === null ? [] : [{ name: asText(basename(plan)), holds: (target) => target === plan, reason: () => planChangeDenial(plan, ledger.plan.path, payload) }]),
  ];
}

// The one protected-path rule: a clear write there is denied, and a command pb cannot read only when its text names one.
function assertNotProtected(root, { payload, targets, canonicalPath }) {
  const writes = writesOf(payload, targets, canonicalPath);
  const text = writes === "unknown" ? payload.tool_input.command.replace(SHELL_QUOTING, "") : "";
  for (const place of protectedPlaces(root, canonicalPath, payload)) {
    const named = writes === "unknown" ? place.name?.exec(text)?.[0] : writes.find(place.holds);
    const reason = named === undefined ? null : place.reason(named);
    if (reason !== null) throw new Denied(writes === "unknown" ? `pb cannot tell what this command writes, and it names ${named}: ${reason}` : reason);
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

// The plan after a Write or Edit, or null when the call cannot show it: a Bash command, a missing field, an absent old_string.
function planAfter({ tool_name: tool, tool_input: input }, oldText) {
  if (tool === "Write") return typeof input.content === "string" ? input.content : null;
  const { old_string: from, new_string: to, replace_all: all } = input;
  if (tool !== "Edit" || typeof from !== "string" || typeof to !== "string" || !oldText.includes(from)) return null;
  return all ? oldText.split(from).join(to) : oldText.replace(from, () => to);
}

function planChangeDenial(plan, shown, payload) {
  const oldText = existsSync(plan) ? readFileSync(plan, "utf8") : "";
  const newText = planAfter(payload, oldText);
  if (newText === null) return `pb cannot see what this call does to the checkboxes of the plan ${shown}, so it is denied during a run: change its text with the Edit tool. Only pb task end sets a checkbox.`;
  return changesCheckbox(oldText, newText) ? `Plan checkbox changes are denied during a run: ${shown}. Only pb task end sets a checkbox.` : null;
}

// ---------- gate policy ----------

// The env var is read here and never by the CLI, because a Bash call's environment does not reach a hook. Claude's
// settings files do set it, so no call may change them during a run (assertNotProtected).
function observedPolicy({ permission_mode: mode }) {
  return process.env[POLICY_ENV] === "auto" ? { mode: "auto", source: POLICY_ENV } : { mode: mode ?? "default", source: "permission_mode" };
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
  if (!claims && !refreshes) return ledger;
  // The session's process goes with each claim and refresh (shared-node/stranded.mjs owner.process), so a session resumed
  // in a new process records the new one at its next refresh. None when this host cannot tell it.
  const process = hookSessionProcess();
  return { ...ledger, owner: { sessionId, lastSeen: new Date().toISOString(), ...(process === null ? {} : { process }) } };
}

// Read once per hook call: withOwner runs again inside the ledger update.
let sessionProcessRead;
const hookSessionProcess = () => (sessionProcessRead ??= { value: sessionProcess() }).value;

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

// pb hands every stage its args from the ledger (stage-args.mjs). Only a run that stored no task takes one from the session,
// once: the start keeps it in the ledger, which every later start reads. A task the stage would refuse stops here, since
// it would refuse after this gate marked it active, stranding it.
const isMissing = (value) => value === undefined || value === null || value === "";
const PLACEHOLDER = /^\s*<[^<>]*>\s*$/;
const isPlaceholder = (task) => PLACEHOLDER.test(typeof task === "object" ? task.description : task);
const sessionTask = (args) => (isMissing(args?.task) || isPlaceholder(args.task) ? null : typeof args.task === "string" ? args.task : taskText(args.task));

const redoRemedy = (called) => `Redo instead: pb stage fail, then start ${called} by name at the next attempt.`;

function taskDenial(called, { args }, task) {
  if (task !== "" || sessionTask(args) !== null) return null;
  return `This run stored no task, so ${called} needs the human's task: pass it as args.task, an object with a description (got ${JSON.stringify(args?.task)}).`;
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
function answeredStep(ledger, { gates, root }, gate = answeredGate(gates, ledger)) {
  if (gate === undefined) return null;
  const stopped = ledger.stop === null ? "" : ` The run stopped: ${ledger.stop.reason}.`;
  const typed = humanCommand(root, `approve ${gate.name}`);
  if (gate.answer === "stop") return `Gate ${gate.name} was answered stop.${stopped} Only the human can go on from here: if they say they want to, run pb gate eval, which asks them in the session; if it cannot be asked, they pick ${typed}.`;
  return `Gate ${gate.name} was answered ${gate.answer}.${stopped} Only the human can go on from here: ask them to pick ${typed}.`;
}

// A design run iterates: the human asks for changes, so a finished design stage runs again at its next attempt.
const startsDesignStageAgain = (stage, ledger) => ledger.taskType === "design" && ledger.stages.some(({ name, status }) => name === stage && status === "done");

function stageDenial(stage, ledger, graph, toolInput, scripts) {
  const called = workflowName(stage);
  if (isStageActive(ledger)) {
    const activeProblem = activeDenial(stage, ledger);
    if (activeProblem) return activeProblem;
  }
<<<<<<< HEAD
  const halted = answeredStep(ledger, graph);
  if (halted) return `Stage order: ${called} cannot start now. ${halted}`;
  const next = nextStage(graph, ledger);
  if (!startsDesignStageAgain(stage, ledger)) {
    if (next === undefined) return `Stage order: ${called} cannot start now. All stages for ${graph.taskType} are done.`;
    if (stage !== next) return `Stage order: ${called} cannot start now. The next stage is ${workflowName(next)}.`;
  }
  const gate = blockingGate(graph.gates, ledger);
  if (gate !== undefined) return `Stage order: ${called} cannot start now. Gate ${gate.name} has not passed: run pb gate eval, and a human must approve it if it asks.`;
  // Base first: a moved base comes in before the task's first commit, so no stage builds on old code.
  const takeIn = baseFirstRoute(graph.root, ledger);
  if (takeIn !== null) return `Stage order: ${called} cannot start now. ${takeIn}`;
  // A stage that failed on each of its tries starts no attempt past them (shared-node/auto-route.mjs STAGE_TRIES).
  if (triesSpentAt(ledger, stage)) return `Stage tries: ${called} cannot start attempt ${nextAttempt(ledger, stage)}. It failed on each of its ${STAGE_TRIES} tries, pb's cap, so pb starts no further attempt: run pb status --action, which sets the unit aside for the human.`;
=======
  // The start pb status names, and only it (next-start.mjs).
  const start = nextStart(ledger, graph);
  const order = `Stage order: ${called} cannot start now.`;
  if (start.held === "answered") return `${order} ${answeredStep(ledger, graph, start.gate)}`;
  if (start.next === undefined) return `${order} All stages for ${graph.taskType} are done.`;
  if (stage !== start.next) return `${order} The next stage is ${workflowName(start.next)}.`;
  if (start.held === "gate") return `${order} Gate ${start.gate.name} has not passed: run pb gate eval, and a human must approve it if it asks.`;
  if (start.held === "take-in") return `${order} ${start.route}`;
  if (start.held === "spent") return `Stage tries: ${called} cannot start attempt ${start.attempt}. It failed on each of its ${STALL_AFTER} tries, pb's cap, so pb starts no further attempt: run pb status --action, which sets the unit aside for the human.`;
>>>>>>> origin/feature/deterministic-workflows
  if (!existsSync(bundlePath(stage))) return `Cannot start ${called}: its built bundle ${bundlePath(stage)} is missing.`;
  const taskProblem = taskDenial(called, toolInput, ledger.task);
  if (taskProblem) return taskProblem;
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
    const attempt = nextAttempt(ledger, stage);
    const task = ledger.task === "" ? sessionTask(toolInput.args) : ledger.task;
    let clean;
    try {
      clean = { ...cleanAttemptLedger(graph.root, ledger, { stage, attempt }), task };
    } catch (e) {
      throw new Denied(`Cannot start ${workflowName(stage)} from the last commit: pb could not put away what the run left uncommitted (${e.message}). Run git status, then pb status, and report it to the human.`);
    }
    // What feeds the stage, as it starts: a stop with all of it unchanged is no rerun (futile-rerun.mjs).
    const inputs = readStageInputs(graph.root, clean.task);
    return { ...withSession(clean, payload), stage: { name: stage, status: "active", runId: null, attempt, scriptHash: bundleHash(stage), startedAt: new Date().toISOString(), inputs } };
  });
}

// The reason a resume is refused, or null. The checks run in order, so a stop wins over every run and bundle check.
function resumeDenial(stage, ledger, toolInput, scripts) {
  const called = workflowName(stage);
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
    // The session runs another pb build than this one (the plugin checkout moved under it): no stage starts or resumes on
    // a mix of the two. Nothing changes, so a restart on this build goes on where the run held.
    const drift = noteBuildDrift(dirname(dirname(dirname(dirname(ledgerPath)))), payload.session_id, () => pbBuild());
    if (drift !== null) throw new Denied(driftAsk(drift, `no stage ${stage}`));
    if (toolInput.resumeFromRunId !== undefined) {
      resumeStage(ledgerPath, stage, payload, scripts);
      return;
    }
    // The human paused the run (pb human pause): a stage already running finishes, but no new one starts.
    if (readPause(dirname(dirname(dirname(dirname(ledgerPath))))) !== null) throw new Denied(`The human paused the run, so stage ${stage} does not start. Tell them it is paused and goes on when they say go on, then end the turn.`);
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

// The agents the designing-ux skill runs itself, between the stages of its design run.
const DESIGN_SKILL_AGENTS = new Set(["design-ux-architect", "design-ux-token-generator", "design-ux-validator", "design-ux-critic"]);

const isDesignSkillStep = (agent, ledger) =>
  ledger.taskType === "design" && !isStageActive(ledger) && ledger.stop === null && DESIGN_SKILL_AGENTS.has(agent);

function checkAgent({ ledger, graph, payload: { agent_id: agentId, tool_input: toolInput } }) {
  const agent = toolInput.subagent_type;
  if (agentId !== undefined || typeof agent !== "string") return;
  const bare = agent.startsWith(PREFIX) ? agent.slice(PREFIX.length) : agent;
  if (!pipelineAgents(PLUGIN_ROOT).has(bare) || isDesignSkillStep(bare, ledger)) return;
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

// Each caller runs its own class of verbs; the main context also runs a planning agent's (pb plan draft).
const callerMayRun = (caller, verbClass) => verbClass === caller || (caller === "main" && verbClass === "subagent");

function checkBash(payload, _ledgerPath, root) {
  const { tool_input: toolInput, agent_type: agentType } = payload;
  const command = toolInput?.command;
  if (!isFilledString(command)) throw new Denied("Bash call has no usable command.");
  if (isReadOnlyHuman(command)) return;
  if (pbMentions(command).some(([word]) => word === "human")) {
    throw new Denied("pb human commands are for the human alone. Ask the human to type the command, with its leading !, at the prompt: a pasted ! line reaches the model.");
  }
  const caller = callerClass(agentType);
  const wrongVerb = pbInvocations(command).map(matchVerb).find((verb) => verb !== undefined && !callerMayRun(caller, classOf(verb)));
  if (wrongVerb !== undefined) {
    throw new Denied(`pb ${wrongVerb} belongs to ${VERB_OWNERS[classOf(wrongVerb)]}, so this caller cannot run it.`);
  }
  if (disguisesPb(command)) throw new Denied(literalWordsDenial(pbInvocations(command).map(matchVerb).find((verb) => verb !== undefined)));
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

function checkQuestion(payload, ledgerPath) {
  const { tool_input: toolInput } = payload;
  if (toolInput?.answers !== undefined) throw new Denied("AskUserQuestion cannot carry its own answers: only a human answers a question.");
  const ledger = readableLedger(ledgerPath);
  const asked = pendingQuestion(ledger);
  const questions = toolInput?.questions;
  const asksTheGate = asked !== null && Array.isArray(questions) && questions.some((question) => asksGate(asked, question));
  // The session's own question is the one rule's (hooks/gate.mjs questionDenial, over auto-route.mjs workCanMove).
  if (!asksTheGate) return;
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

const isOneTestIdCommand = (command) => ONE_TEST_ID_STARTS.some((start) => command.startsWith(start) && KEY_TOKEN.test(command.slice(start.length)));

// pb tdd carry names the test list key it writes; a parsed key leaves no shell syntax to expand.
const TDD_CARRY_START = `${PB_COMMAND} tdd carry `;
function isTddCarryCommand(command) {
  if (!command.startsWith(TDD_CARRY_START)) return false;
  const key = command.slice(TDD_CARRY_START.length);
  return isKey(key) && parseKey(key).role === "create-test-placeholders" && parseKey(key).item === null;
}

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
  return RUNNER_COMMANDS.includes(command) || isOneTestIdCommand(command) || isCheckpointCommand(command) || isArtifactCheckCommand(command) || isTddCarryCommand(command) || isRollbackCommand(command);
}

// The main verbs that push or edit a pull request keep their permission prompt, so the human sees the one call that reaches out.
const MAIN_AUTO_VERBS = [...VERB_CLASSES.main.filter((verb) => !["publish", "pr refresh"].includes(verb)), ...VERB_CLASSES.subagent];
const PB_START = `${PB_COMMAND} `;

// A word a shell reads as itself: no quoting, redirect, operator, expansion or whitespace.
const PLAIN_WORD = /^[A-Za-z0-9_][A-Za-z0-9_.\/:=@+,-]*$|^--?[A-Za-z0-9][A-Za-z0-9_.\/:=@+,-]*$/;

// The main context's own pb command, by itself: this plugin's CLI, one of the verbs, plain words one space apart.
function isMainCommand({ tool_name: tool, tool_input: toolInput, ...payload }, verbs = MAIN_AUTO_VERBS, fromSubagent = false) {
  if (tool !== "Bash" || isSubagentCall(payload) !== fromSubagent || typeof toolInput?.command !== "string" || !toolInput.command.startsWith(PB_START)) return false;
  const rest = toolInput.command.slice(PB_START.length);
  if (READ_ONLY_HUMAN.test(rest)) return !fromSubagent;
  if (QUOTED_QUESTION.test(rest)) return verbs.includes("question add");
  if (QUOTED_PROPOSAL.test(rest)) return verbs.includes("config propose");
  const words = rest.split(" ");
  const plain = (word, i) => PLAIN_WORD.test(word) || (FILE_FLAGS.has(words[i - 1]) && FILE_PATH_WORD.test(word));
  return words.every(plain) && (verbs.includes(matchVerb(words)) || isHelpLine(words));
}

// pb human config show only reads the pending config changes, so the main context runs it, in this exact form alone, to
// show the human what they approve before they type a line.
const READ_ONLY_HUMAN = /^human config show(?: \d+)?$/;
const isReadOnlyHuman = (command) => command.startsWith(PB_START) && READ_ONLY_HUMAN.test(command.slice(PB_START.length));

// A file form's path (shared-node/file-forms.mjs): a plain word that may start with a dot, as .pairingbuddy/run/input/ does.
const PLAIN_PATH = String.raw`\.?[A-Za-z0-9_][A-Za-z0-9_.\/:=@+,-]*`;
const FILE_PATH_WORD = new RegExp(`^${PLAIN_PATH}$`);
const FILE_FLAGS = new Set(Object.values(FILE_FORMS).flatMap(Object.keys));

// pb question add's doubt is free words, so it alone may end in one single-quoted argument with no quote inside, which the
// shell takes literally: nothing in it runs. A --recommend with its own single-quoted words may come before the text.
const QUOTED_QUESTION = /^question add (?:--recommend '[^'\n]+' )?--text '[^'\n]+'$/;

// pb config propose's value and reason are free text too, a template's braces included: plain file and key words, then one
// single-quoted value and one single-quoted reason, each with no quote inside, or either one's file form.
const QUOTED_PROPOSAL = new RegExp(String.raw`^config propose (?:test|git)-config\.json [A-Za-z0-9_.]+ (?:'[^'\n]*'|--value-file ${PLAIN_PATH}) (?:--reason '[^'\n]+'|--reason-file ${PLAIN_PATH})$`);

// Before a run exists the main context starts or inspects one with these, so they need no prompt either.
const NO_RUN_VERBS = ["status", "unit open", "unit status", "unit rebase", "run open", "plan next", "plan new", "plan list", "plan slices", "plan draft", "question settle", "question add", "guidance record"];

// With no run open, the reason to allow the main context's exact pb command, or null.
export function noRunAllowReason(payload) {
  if (isSubagentCommand(payload)) return SUBAGENT_AUTO_ALLOW_REASON;
  return isMainCommand(payload, NO_RUN_VERBS) ? NO_RUN_AUTO_ALLOW_REASON : null;
}

// ---------- entry ----------

const LEDGER_CHECKS = { Workflow: checkWorkflow, Agent: checkAgent };

const NO_LEDGER_CHECKS = { Bash: checkBash, AskUserQuestion: checkQuestion };

function checkLedgerRun(root, { payload }) {
  const ledgerPath = ledgerPathOf(root);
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
    LEDGER_CHECKS[payload.tool_name]({ root, ledgerPath, ledger, graph, payload });
  }
  // A Workflow records with its stage start, and any other workflow leaves the run untouched.
  if (payload.tool_name !== "Workflow") recordSession(ledgerPath, ledger, payload);
}

function checkRun(root, context) {
  assertNotProtected(root, context);
  assertReadConfined(root, context, context.canonicalPath);
  try {
    checkLedgerRun(root, context);
  } catch (e) {
    if (e instanceof LedgerShaMismatch) throw new Denied(shaMismatchRemedy(e.message, root));
    throw e;
  }
}

// A stage start (or resume) that got this far passed every stage-order check. The stage reads its args from pb at its start
// (stage-args.mjs, through the runner-return hook), so whatever the session relayed is never what it runs on. Under auto it
// is allowed outright, so auto mode's classifier never denies the one step that moves the run, and never falls back to a
// prompt nobody answers. In a session with a human the start's prompt is their consent to spend tokens on the stage, so pb
// asks it and never answers it for them. Null for any other call.
function stageStart(runRoots, payload) {
  if (payload.tool_name !== "Workflow" || payload.agent_id !== undefined || calledStage(payload.tool_input ?? {}) === undefined) return null;
  const root = runRoots.find((dir) => existsSync(ledgerPathOf(dir)));
  if (root === undefined) return null;
  return noHumanAnswers(payload) ? { decision: "allow", reason: STAGE_START_ALLOW_REASON } : { decision: "ask", reason: STAGE_START_ASK_REASON };
}

const ledgerPathOf = (root) => join(root, ".pairingbuddy", "run", "task", "ledger.json");

// Returns the reason for an explicit allow, a stage start's { decision, reason }, or null to add no decision. sessionRoot is the run the session's own
// position gave, cwd or pointer; a run reached only through a target path does not bind it.
export function checkCall({ runRoots, sessionRoot, payload, targets, reads = [], canonicalPath }) {
  assertNoDrift(payload);
  if (sessionRoot !== null && payload.agent_id === undefined) bindSession(payload.session_id, sessionRoot);
  for (const root of runRoots) checkRun(root, { payload, targets, reads, canonicalPath });
  if (isRunnerCommand(payload)) return AUTO_ALLOW_REASON;
  const start = stageStart(runRoots, payload);
  if (start !== null) return start;
  if (isSubagentCommand(payload)) return SUBAGENT_AUTO_ALLOW_REASON;
  return isMainCommand(payload) ? MAIN_AUTO_ALLOW_REASON : null;
}

// A planning agent's own pb command (pb plan draft), by itself in plain words: it writes one page and asks nothing.
const isSubagentCommand = (payload) => payload.agent_type !== RUNNER_AGENT && isMainCommand(payload, VERB_CLASSES.subagent, true);
