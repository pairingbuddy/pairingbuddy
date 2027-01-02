// Progress rule 3 (ARCHITECTURE.md): pb never names a step the next command would refuse. Each verb a route names with a
// refusal on the run's state exposes it here as its precondition, read-only: the verb refuses with it (cli/pb.mjs) and pb
// status --action checks it before naming the step (next-action.mjs). A failing one gives way to the next candidate, else the
// run waits or auto sets the unit aside; what a verb learns only by acting is the loop guard's (auto-loop.mjs).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isAutoMode } from "./auto-mode.mjs";
import { branchOf, isOnHead, remainingFiles } from "./checkpoint.mjs";
import { findingGist, fixedSurvivors, publishApproval, suiteGreenAtHead } from "./gates.mjs";
import { isPublishRun, isRefreshRun } from "./ledger.mjs";
import { unitPlanFacts } from "./next-unit.mjs";
import { readEntry } from "./parked.mjs";
import { placeholderReason } from "./placeholder-test.mjs";
import { isHumanTitle } from "./plan.mjs";
import { configFileOf } from "./plan-store.mjs";
import { localPublishRefusals, recordedTasks, untickedTasks } from "./publish.mjs";
import { autoNow } from "./session-mode.mjs";
import { placeOf } from "./stale-findings.mjs";
import { isDefinedIn } from "./test-names.mjs";
import { decisionBehaviour } from "./task-decision.mjs";
import { edgeGapStates } from "./edge-behaviour.mjs";
import { workRoute } from "./auto-route.mjs";
import { TestRunRefused, followed, readTestConfig, taskTestRows, testFilesOf } from "./test-run.mjs";
import { ownRange } from "./unit.mjs";
import { conflictHold, conflictMendAction, droppedHoldAt, foreignMergeProblem, droppedRemedy, isRestoreRun, restoreRan, restoreStepOf } from "./unit-end.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";
import { pbCommand, taskDoneCommand } from "./verbs.mjs";

const TDD_STAGE = "code-tdd";
const runDirOf = (root) => join(root, ".pairingbuddy", "run");
const taskDirOf = (root) => join(runDirOf(root), "task");

// What read gives, or none where it throws.
const orNone = (read, none = null) => {
  try {
    return read();
  } catch {
    return none;
  }
};

// A file read (and parsed: JSON unless told otherwise), or null when it cannot be.
const jsonAt = (path, parse = JSON.parse) => orNone(() => parse(readFileSync(path, "utf8")));

// git's output in the unit's checkout, or null where git says no.
const gitOut = (root, args) => {
  const result = spawnSync("git", args, { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return result.status === 0 ? result.stdout : null;
};

// The open unit's record, or { problem } when it is missing or does not read (what every verb that needs one refuses with).
function openUnit(root) {
  const path = join(runDirOf(root), "unit.json");
  if (!existsSync(path)) return { problem: `no unit is open (${path} is missing)` };
  const unit = jsonAt(path);
  return unit === null ? { problem: `${path} is unreadable` } : { unit };
}

// One refusal for an open run of any shape, whether or not its ledger reads. A publish open adds what it was for.
export function runOpenRefusal(dir, kind) {
  const base = `a run is already active at ${dir}`;
  return kind === "publish" ? `${base}, so no publish run was opened. Run ${pbCommand("status --action")} to go on; a task run is ended with ${pbCommand("task end")}` : base;
}

// The merge that dropped the base's work, as the refusal a verb gives over it (lead: what did not happen), or null.
function droppedProblem(root, unit, lead) {
  const hold = droppedHoldAt(root, unit);
  return hold === null ? null : `${lead}: ${hold.reason}. ${droppedRemedy(unit, hold)}`;
}

// The build's latest test rows, which say which test was written for which case: none on a route with no build, or before
// its first test list.
export function edgeGapRows(root, ledger) {
  const attempts = (ledger.stages ?? []).filter(({ name }) => name === TDD_STAGE).map(({ attempt }) => attempt ?? 0);
  const attempt = Math.max(0, ...attempts, ledger.stage?.name === TDD_STAGE ? ledger.stage.attempt : 0);
  if (attempt === 0) return [];
  try {
    return taskTestRows(readTestConfig(root, ledger.configHash), root, ledger, { name: TDD_STAGE, attempt });
  } catch (e) {
    if (e instanceof TestRunRefused || e?.code === "ENOENT") return [];
    throw e;
  }
}

// A file's text in the tree, or null when it cannot be read.
export const textAt = (root, file) => jsonAt(join(root, file), String);

// A "done" pb recorded is a claim (Progress rule 2), backed only by the tree at HEAD: a listed test when HEAD holds it, no
// placeholder; a finding called fixed when the change since it was judged, or an existing test the build declared covers
// (already_covered, in HEAD, green), reached its file, its test or a file its fixer declared. One a decided question names
// (places) is the answer's: kept when it declares no change (decisionBehaviour), when its work is the refactor route's,
// which a run of its own does (workRoute), or while its item is unbuilt (items).
export function unbackedFindings(root, ledger, items = edgeGapStates({ tests: ledger.tests, rows: edgeGapRows(root, ledger), checkpoints: ledger.checkpoints ?? [], rollbacks: ledger.fixes?.rollbacks ?? [] })) {
  const kept = (jsonAt(join(runDirOf(root), "unit.json"))?.questions ?? []).filter((q) => Array.isArray(q?.places) && typeof q.answer === "string" && (decisionBehaviour(q) === null || workRoute(q) === "refactor" || items.some(({ from, text, built }) => from?.step === "decision" && text === decisionBehaviour(q) && !built))).flatMap(({ places }) => places.map(({ where, since }) => `${where} ${since}`));
  const named = suiteGreenAtHead(root, ledger) ? Object.values(ledger.tests?.perTest ?? {}).flatMap(({ covered }) => (covered?.guard === "existing" && Array.isArray(covered.existing) ? covered.existing : [])) : [];
  const covering = (named.length === 0 ? [] : orNone(() => followed(readTestConfig(root, ledger.configHash), root, named), named)).filter(({ test_file: file, test_function: name }) => isDefinedIn(textAt(root, file) ?? "", name)).map(({ test_file: file }) => file);
  const reached = ([file, ...declared], since, changed = [...(gitOut(root, ["diff", "--name-only", "--no-renames", since, "HEAD"]) ?? "").split("\n"), ...covering]) => [file, ...declared].some((one) => changed.includes(one)) || orNone(() => testFilesOf(readTestConfig(root, ledger.configHash), file, changed), []).length > 0;
  return fixedSurvivors(root, ledger).filter(({ where, since, declared }) => placeOf(where) !== null && typeof since === "string" && !kept.includes(`${where} ${since}`) && isOnHead(root, since) && !reached([placeOf(where).file, ...declared], since));
}
export function unbackedDone(root, ledger) {
  const cut = new Set((Array.isArray(ledger.tests?.cut) ? ledger.tests.cut : []).map(({ id }) => id));
  const tests = edgeGapRows(root, ledger).filter((row) => !cut.has(row.test_id) && row.existing !== true).flatMap((row) => {
    const text = textAt(root, row.test_file);
    const why = text === null || !isDefinedIn(text, row.test_function) ? "it is not in the tree at HEAD" : placeholderReason(text, row.test_function);
    return why === null ? [] : [`${row.test_id} (${row.test_function} in ${row.test_file}): ${why}`];
  });
  const fixes = unbackedFindings(root, ledger).map((finding) => `"${findingGist(finding)}": the review called it fixed, and nothing since ${finding.since.slice(0, 7)} changed its file, its test or a file its fix declared, nor does a passing existing test the build declared cover it`);
  const named = [...(tests.length === 0 ? [] : [`pb never takes a test that is gone or still a placeholder as done: ${tests.join("; ")}`]), ...fixes];
  return named.length === 0 ? null : `pb takes no done the tree at HEAD does not hold. ${named.join(". ")}. Nothing was touched: write each real test or have the human cut it with a reason, and fix each finding or keep it as it is with ${pbCommand("question add --text '<why>'")} (no --recommend), then run the same command again`;
}

// pb task end. ledger: the open run's. The restore run of the merge that holds the unit is never refused over that merge:
// it ends with its verdict (unit-end.mjs restoreVerdict), so the step that repairs the merge never refuses naming itself.
// Every done it would record must be backed by the tree at HEAD (unbackedDone, which every stage finish checks too).
export function taskEndProblem(root, ledger) {
  if (isPublishRun(ledger)) return `this is a publish run, which has no task to end. Nothing was touched: run ${pbCommand("publish")} once G:publish is approved`;
  if (isRefreshRun(ledger)) return `a refresh run has no task to end. Nothing was touched: run ${pbCommand("pr refresh")} once G:publish is approved`;
  if (ledger.plan?.title && isHumanTitle(ledger.plan.title)) return `the task "${ledger.plan.title}" is a human task: only a person does it, then picks ${taskDoneCommand(root, ledger.plan.path, ledger.plan.title)}, so the task cannot end. Nothing was touched`;
  const { unit } = openUnit(root);
  const hold = unit === undefined ? null : droppedHoldAt(root, unit);
  if (hold !== null && !isRestoreRun(ledger, hold)) return `the task cannot end, and nothing was ticked: ${hold.reason}. ${droppedRemedy(unit, hold)}`;
  const missing = (ledger.commits ?? []).filter((sha) => !isOnHead(root, sha));
  return missing.length === 0 ? unbackedDone(root, ledger) : `these commits of this run are no longer on HEAD, so the task cannot end. Restore them, nothing was touched: ${missing.join(", ")}`;
}

// pb publish's refusals on the run's state, which it gives before it reads anything else: a publish run, nothing a base
// merge left holding the unit, and no unit under it still unpublished. A keep-local answer finishes with nothing to check.
export function publishStateProblem(root, ledger) {
  if (!isPublishRun(ledger)) return `pb publish needs a publish run, and the open run is a ${ledger.kind} run. Nothing was touched: end the task with ${pbCommand("task end")}, then open the publish run with ${pbCommand("run open --kind publish")}`;
  if (publishApproval(ledger) === "keep-local") return null;
  const { unit, problem } = openUnit(root);
  if (problem !== undefined) return problem;
  const hold = conflictHold(root, unit);
  if (hold !== null) return `not published: ${hold.reason}. Nothing was pushed or opened: run ${pbCommand("status --action")}, which names the task that resolves them`;
  const dropped = droppedProblem(root, unit, "not published, nothing was pushed or opened") ?? foreignMergeProblem(root, unit, "nothing was pushed or opened")?.text;
  if (dropped) return dropped;
  if (unit.stackedOn?.local !== true) return null;
  return `not published: ${unit.branch} stacks on ${unit.stackedOn.unit}'s branch ${unit.stackedOn.branch}, and ${unit.stackedOn.unit} is not published yet: pb publishes it first, so a unit never goes out before the one it stacks on. Nothing was pushed or opened: run ${pbCommand("status --action")}`;
}

// pb publish's precondition: its refusals on the run's state, then the checks of its plan (publish.mjs publishSteps) that
// read only the unit, its plan and the checked-out branch, which the verb meets in that plan with the rest.
export function publishProblem(root, ledger) {
  const stated = publishStateProblem(root, ledger);
  if (stated !== null || publishApproval(ledger) === "keep-local") return stated;
  const { unit } = openUnit(root);
  const commits = (gitOut(root, ["rev-list", "--reverse", ...ownRange(unit.baseSha, unit.fixBase, unit.refMerges)]) ?? "").split("\n").filter(Boolean);
  const reasons = localPublishRefusals({ unit, commits, publishMode: jsonAt(configFileOf(root, "git-config.json"))?.pr?.publish, currentBranch: branchOf(root), ...unitPlanFacts(root, unit) });
  return reasons.length === 0 ? null : `not published: ${reasons.join("; ")}`;
}

// pb unit status over a merge on the unit's line that dropped the base's work (unit-end.mjs droppedHoldAt): it rolls an
// unpushed one back only under auto, on a clean tree, on the unit's branch; the restore run of the merge being open, or
// the task that restores it to come, holds the base without a refusal. Any other such merge is the human's.
// gitConfig: the git settings the verb loaded, else read from git-config.json without writing it.
export function droppedMergeProblem(root, unit, gitConfig = null) {
  const hold = droppedHoldAt(root, unit, gitConfig);
  if (hold === null) return null;
  const refusal = `the base was not taken in, and nothing was recorded: ${hold.reason}. ${droppedRemedy(unit, hold)}`;
  if (hold.rollback) return (isAutoMode(undefined) || autoNow(root, null)) && remainingFiles(root).length === 0 && branchOf(root) === unit.branch ? null : refusal;
  if (isRestoreRun(jsonAt(join(taskDirOf(root), "ledger.json")), hold)) return null;
  const planned = typeof unit.plan === "string" && unit.plan !== "";
  return restoreRan(unit, hold) || (!planned && restoreStepOf(unit, hold) === null) ? refusal : null;
}

// pb run open: a publish run needs a unit whose planned tasks all have a task record and whose plan has none left to
// tick, nothing a base merge left holding it and no merge of anything else in its range; any run, that no run is open.
export function runOpenProblem(root, kind) {
  if (kind !== "publish") return existsSync(taskDirOf(root)) ? runOpenRefusal(taskDirOf(root), kind) : null;
  const { unit, problem } = openUnit(root);
  if (problem !== undefined) return problem;
  if (!Array.isArray(unit.tasks)) return `${join(runDirOf(root), "unit.json")} has no tasks list, so no publish run was opened`;
  if (existsSync(taskDirOf(root))) return runOpenRefusal(taskDirOf(root), "publish");
  if (unit.tasks.length === 0) return `the unit has no ended task, so there is nothing to publish yet and no publish run was opened. End the task with ${pbCommand("task end")} first`;
  const hold = conflictHold(root, unit);
  if (hold !== null) return `${hold.reason}, so no publish run was opened. ${conflictMendAction(root, unit)}`;
  const dropped = droppedProblem(root, unit, "no publish run was opened") ?? foreignMergeProblem(root, unit, "no publish run was opened")?.text;
  if (dropped) return dropped;
  const facts = unitPlanFacts(root, unit);
  const unrecorded = recordedTasks({ unit, ...facts });
  if (unrecorded !== null) return `${unrecorded}, so no publish run was opened. End each task with ${pbCommand("task end")} first`;
  const unticked = untickedTasks({ unit, ...facts });
  return unticked === null ? null : `${unticked}, so no publish run was opened`;
}

// pb unit switch <parked id>: no run open without its unit, a tree clean outside pb's own state (the switch sets the open
// unit aside and checks another branch out), and the parked unit's branch still there. A name other than a parked id is
// the verb's to look up (it may ask the remote), so only an id is checked here.
export function unitSwitchProblem(root, name) {
  if (existsSync(taskDirOf(root)) && !existsSync(join(runDirOf(root), "unit.json"))) return "a run is open with no unit, so no parked unit was taken up: finish that run first. Nothing was touched";
  const dirty = remainingFiles(root);
  if (dirty.length > 0) return `the tree has uncommitted changes, so no parked unit was taken up: ${dirty.join(", ")}. Nothing was touched`;
  const entry = typeof name === "string" ? readEntry(root, name) : null;
  if (typeof entry?.branch !== "string" || gitOut(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${entry.branch}`]) !== null) return null;
  return `"${entry.unit ?? entry.branch}"'s branch ${entry.branch} is gone, so it was not taken up: restore the branch first. Nothing was touched`;
}

// A precondition read from the open run's ledger: with none to read, the verb refuses on its own.
const onLedger = (problemOf) => (root) => {
  const ledger = jsonAt(join(taskDirOf(root), "ledger.json"));
  return ledger === null ? null : problemOf(root, ledger);
};

// The precondition of each verb a route can name, by the verb's words: (root, args) => the refusal it would give, or null.
export const PRECONDITIONS = {
  "task end": onLedger(taskEndProblem),
  publish: onLedger(publishProblem),
  "run open": (root, args) => runOpenProblem(root, args[args.indexOf("--kind") + 1]),
  "unit status": (root) => {
    const { unit } = openUnit(root);
    return unit === undefined ? null : droppedMergeProblem(root, unit);
  },
  "unit switch": (root, [name]) => unitSwitchProblem(root, name),
};

// Where an action tells the session to run a pb command: "Run <pb> …", "run <pb> …", "… with <pb> …".
const LEADS = ["Run ", "run ", "with "];

// The words after a named verb up to the end of its clause: a word ending in ".", ":", ";" or "," closes it.
function clauseWords(rest) {
  const words = [];
  for (const word of rest.trim().split(/\s+/).filter(Boolean)) {
    const bare = word.replace(/[.:;,]+$/, "");
    if (bare !== "") words.push(bare);
    if (bare !== word) break;
  }
  return words;
}

// The step an action names, { verb, args }: the first pb command it tells the session to run, read against pb's own way
// of writing one (verbs.mjs pbCommand), never a guess at the action's wording. A verb with no precondition named first is
// still the step. Null when the action names no pb command.
export function stepNamed(action) {
  if (typeof action !== "string") return null;
  const prefix = pbCommand("");
  const starts = LEADS.map((lead) => action.indexOf(`${lead}${prefix}`)).filter((at) => at !== -1);
  if (starts.length === 0) return null;
  const rest = action.slice(action.indexOf(prefix, Math.min(...starts)) + prefix.length);
  const verb = Object.keys(PRECONDITIONS).find((name) => rest.startsWith(name) && !/[\w-]/.test(rest.charAt(name.length)));
  return verb === undefined ? { verb: clauseWords(rest).slice(0, 2).join(" "), args: [] } : { verb, args: clauseWords(rest.slice(verb.length)) };
}

// The refusal the step an action names would meet now, { verb, command, message }, or null when it passes. Never throws:
// a check that fails to read passes, and the verb refuses on its own.
function refusalOf(root, action, checks) {
  const step = stepNamed(action);
  const check = step === null ? undefined : checks[step.verb];
  if (check === undefined) return null;
  const message = orNone(() => check(root, step.args));
  return message === null ? null : { verb: step.verb, command: [step.verb, ...(step.verb === "run open" || step.verb === "unit switch" ? step.args : [])].join(" "), message };
}

// The first candidate whose step passes its precondition: { action, at (its place), refused: null }; with none passing,
// { action: null, at: -1, refused } with the first refusal met. candidates: functions giving an action, or null when they
// have nothing to say.
export function firstPassing(root, candidates, checks = PRECONDITIONS) {
  let refused = null;
  for (const [at, candidate] of candidates.entries()) {
    const action = candidate();
    if (typeof action !== "string") continue;
    const refusal = refusalOf(root, action, checks);
    if (refusal === null) return { action, at, refused: null };
    refused ??= refusal;
  }
  return { action: null, at: -1, refused };
}

const sentence = (text) => {
  const said = String(text ?? "").trim();
  return /[.!?]$/.test(said) ? said : `${said}.`;
};

// What status says when no candidate passes, with a human in the session: the refusal and its reason, never the verb.
export const refusedAction = (refusal) =>
  `pb ${refusal.command} would refuse on the state the run is in now: ${sentence(refusal.message)} Do not run pb ${refusal.command} as things stand. If the way through it names is a step you can take, take it, then run pb status --action again; otherwise tell the human in plain words what pb would refuse and why, and go no further.`;

// The same with no human in the session: the way around it. The open unit is set aside with the refusal recorded for the
// human (pb status --action --skip, route-skip.mjs), touching no commit or branch, and the next unit goes on.
export const refusedRouteAround = (refusal, skip) =>
  `pb ${refusal.command} would refuse on the state the unit is in now: ${sentence(refusal.message)} Do not run it as things stand, and do not work around pb by hand: run ${skip} '${`pb ${refusal.command} would refuse on this state`.replace(/'/g, "")}'. pb sets the open unit aside with that refusal recorded for the human to answer from /pb-questions, touches no commit or branch, and names the next step: do that one.`;
