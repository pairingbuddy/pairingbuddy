// What a stage attempt leaves behind: its returns, whether its evidence is complete, its report and its spend.
// A model wrote the returns, so a return counts only under its own key at its own attempt. Node built-ins only.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { suiteRed } from "./baseline.mjs";
import { fullRunStanding } from "./full-suite.mjs";
import { REFACTOR_CODE_ROLE, REFACTOR_TESTS_ROLE } from "./checkpoint.mjs";
import { pendingEdgeGaps } from "./edge-behaviour.mjs";
import { parseFixNotes } from "./fix-notes.mjs";
import { fixKeepProblem, scenariosProblem } from "./handoffs.mjs";
import { plainName } from "./plain-names.mjs";
import { isTestPath } from "./related-tests.mjs";
import { currentVersionKey, newestKeyAmong, scenariosKeyOf } from "./standing-scenarios.mjs";
import { lensSlug, parseKey } from "./keys.mjs";
import { acceptVerdict, lensOfPart, mergeLensReturns, pieceCoverage, subjectPiecesAt, wiredLensConfig } from "./lens-merge.mjs";
import { TOKENS_UNIT, isFinishCommand, returnKeyOf, spentTokensOf } from "./spent-line.mjs";
import { evidenceFor, isVoidedAttempt, returnFileKey } from "./stages.mjs";
import { reviewSkipOf, skippedStepOf, skippedSteps } from "./skipped-steps.mjs";
import { STALL_AFTER } from "./limits.mjs";
import { statedOf } from "./stated-type.mjs";
import { shrinkText } from "./suite-shrink.mjs";

const REPORT_LISTS = ["survivors", "refuted", "gaps", "uncovered", "unrefuted"];

export const SPEND_LABEL = `tokens are ${TOKENS_UNIT} from budget.spent(), and unknown while tokensKnown is false, so a 0 there is no measurement. agents counts recorded returns.`;

// ---------- returns ----------

// The artifact file names, or none when the folder is not there yet (a run before its first return).
const artifactFiles = (artifactsDir) => {
  try {
    return readdirSync(artifactsDir);
  } catch (e) {
    if (e?.code === "ENOENT") return [];
    throw e;
  }
};

function stageReturns(artifactsDir, name) {
  return artifactFiles(artifactsDir)
    .filter((file) => file.endsWith(".json") && !file.startsWith("."))
    .map((file) => ({ pbKey: file.slice(0, -".json".length), ...returnFileKey(file) }))
    .filter(({ stage }) => stage === name)
    .sort((a, b) => a.pbKey.localeCompare(b.pbKey));
}

const fixReturnKeys = (artifactsDir, name) => stageReturns(artifactsDir, name).filter(({ role }) => role === "fix").map(({ pbKey }) => pbKey);
export const returnsAt =(artifactsDir, { name, attempt }) => stageReturns(artifactsDir, name).filter((key) => key.attempt === attempt);

// The return filed under this key, or null when it cannot be read or names another key.
export function readReturn(artifactsDir, pbKey) {
  try {
    const artifact = JSON.parse(readFileSync(join(artifactsDir, `${pbKey}.json`), "utf8"));
    return artifact?.pb_key === pbKey ? artifact : null;
  } catch {
    return null;
  }
}

// The newest return under any key that match accepts, newest by attempt then round, or null.
export const newestReturnMatching = (artifactsDir, match) => newestKeyAmong(artifactFiles(artifactsDir), match);

// The newest return of a role under any key with no item, or null. keep decides which attempts count.
export const newestReturn = (artifactsDir, role, keep = () => true) => newestReturnMatching(artifactsDir, (key) => key.role === role && key.item === null && keep(key));

// The return the intake stage keeps standing at this attempt: its newest classify-task or fix return, as { role, content }, or null when none.
// A rolled-back fix was moved to rejected/, so whatever stands here is the kept one.
export function keptIntakeReturn(artifactsDir, attempt) {
  const pbKey = currentVersionKey(artifactFiles(artifactsDir), { name: "intake", attempt });
  if (pbKey === null) return null;
  return { role: returnFileKey(`${pbKey}.json`).role, content: readReturn(artifactsDir, pbKey) };
}

// The scenarios the build stands on (standing-scenarios.mjs scenariosKeyOf), or null. The tdd stage writes tests from
// these, and G:scenarios shows them.
export const scenariosKey = (artifactsDir, ledger) => scenariosKeyOf(artifactFiles(artifactsDir), ledger);

export const SCOPE_ROLE = "scope-refactoring";
export const SCOPE_STAGE = "code-refactor-scope";

// The scope return that stands, as { key, content }, or null: the newest scope-refactoring return of a scope attempt that is not void.
export function standingScope(artifactsDir, ledger) {
  const stands = ({ role, item, stage, attempt }) => role === SCOPE_ROLE && item === null && stage === SCOPE_STAGE && !isVoidedAttempt(ledger, stage, attempt);
  const key = newestReturnMatching(artifactsDir, stands);
  const content = key === null ? null : readReturn(artifactsDir, key);
  return content === null ? null : { key, content };
}

// A finding's place as a scope issue's file and line: "tests/x.json:12 (the call)" is file tests/x.json, line 12.
function placeOf(where) {
  const text = String(where ?? "").trim().replace(/\s+\(.*\)\s*$/, "");
  const found = /^(.*?):(\d+)(?:-\d+)?$/.exec(text);
  return found === null ? { file: text } : { file: found[1], line: Number(found[2]) };
}

// The scope review's findings that say the scoped change will break a file the scope leaves alone (breaks: true: a
// caller, test or fixture of what it deletes or renames), each as a scope issue. Such a break is never left as is: it
// joins the scope, so this refactor fixes it, rather than the safety net catching it later at a higher cost.
export function scopeBreaks(artifactsDir, ledger, attempt) {
  const { survivors = [] } = lensRoundAt(artifactsDir, { name: SCOPE_STAGE, attempt }, ledger?.taskType);
  return survivors.filter(isBreak).map((finding) => ({
    ...placeOf(finding.where),
    issue_type: "known break",
    description: String(finding.claim ?? finding.title ?? ""),
    suggestion: "Make it work with the scoped change, in this refactor",
  }));
}

// A scope review finding that names a file the scoped change will break.
export const isBreak = (finding) => finding?.breaks === true && String(finding.where ?? "").trim() !== "";

// The refactor steps the standing scope plans, code issues first, then the breaks its review found (scopeBreaks), each a
// code or a tests step by its file; or null when no scope stands.
export function refactorSteps(artifactsDir, ledger) {
  const scope = standingScope(artifactsDir, ledger);
  if (scope === null) return null;
  const { code_issues: code = [], test_issues: tests = [] } = scope.content;
  const breaks = scopeBreaks(artifactsDir, ledger, parseKey(scope.key).attempt).map((issue) => ({ role: isTestPath(issue.file) ? REFACTOR_TESTS_ROLE : REFACTOR_CODE_ROLE, issue }));
  return [...code.map((issue) => ({ role: REFACTOR_CODE_ROLE, issue })), ...tests.map((issue) => ({ role: REFACTOR_TESTS_ROLE, issue })), ...breaks].map((step, index) => ({ item: `step${index + 1}`, ...step }));
}

// ---------- evidence ----------

function artifactProblem(role, { artifactsDir, ledger }) {
  const { stage } = ledger;
  const returns = stageReturns(artifactsDir, stage.name).filter((key) => key.role === role);
  const current = returns.filter(({ attempt }) => attempt === stage.attempt);
  if (current.length === 0) {
    const others = [...new Set(returns.map(({ attempt }) => attempt))];
    return `artifact:${role} has no return at attempt ${stage.attempt}${others.length > 0 ? `, only at attempt ${others.join(", ")}` : ""}`;
  }
  const unreadable = current.find(({ pbKey }) => readReturn(artifactsDir, pbKey) === null);
  if (unreadable !== undefined) return `artifact:${role} return ${unreadable.pbKey} cannot be read`;
  return Object.hasOwn(HANDOFFS, role) ? HANDOFFS[role]({ artifactsDir, ledger }) : null;
}

// The scenarios that stand, judged as the tests stage would take them, or null while none stands.
function standingScenariosProblem({ artifactsDir, ledger }) {
  const key = scenariosKey(artifactsDir, ledger);
  if (key === null) return null;
  return scenariosProblem(readReturn(artifactsDir, key), ledger.taskType);
}

// Why the stage could not finish with this fix's return standing, in the words of the check the fix loop runs before it
// keeps a fix (handoffs.mjs fixKeepProblem), or null. pb rollback's note for a fix no checker judged carries these words.
export function unkeepableFixProblem(artifactsDir, ledger, key) {
  const { stage, role } = parseKey(key);
  if (role !== "fix") return null;
  return fixKeepProblem(stage, readReturn(artifactsDir, key), ledger.taskType);
}

// What the next stage needs from a return, checked where the return was made: a return the next stage cannot start
// from does not finish its own stage, so the stop lands on the stage that failed and names it.
const HANDOFFS = { "enumerate-scenarios-and-test-cases": standingScenariosProblem };

// The full suite the stage after the build ran before its first fix, at this attempt, failed: the build left a test
// failing, and every fix after it would fail on that. The build runs again, and its finish opens the failing tests.
export function suiteRedProblem({ ledger }) {
  const full = ledger.tests?.full;
  if (!suiteRed(full) || full.stage !== ledger.stage?.name || full.attempt !== ledger.stage?.attempt) return null;
  const failed = (full.runs ?? []).filter(({ exitCode, timedOut, ranNone }) => exitCode !== 0 || timedOut || ranNone === true).length;
  if (failed === 0 && Array.isArray(full.shrink)) return `the full suite shrank before the first fix, so the build left tests out of it. ${shrinkText(full.shrink)}`;
  return `the full suite fails before the first fix (${failed} ${failed === 1 ? "run" : "runs"} failed), so the build left a test failing`;
}

// The task a red suite's mend clears the way for (pb stage back), until the run is back on its type: { taskType, task }.
export function resumeOf(ledger) {
  const resume = (ledger.sentBack ?? []).findLast(({ to }) => to === "intake")?.resume;
  return resume !== undefined && ledger.taskType !== resume.taskType ? resume : null;
}

// Behaviour pb handed back to the build (edge-behaviour.mjs): a fix or a step after the build would have written it with
// no failing test first, so the build writes it as a new test case.
function edgeGapsProblem({ ledger, edgeFacts = { tests: ledger.tests } }) {
  const pending = pendingEdgeGaps(edgeFacts);
  if (pending.length === 0) return null;
  return `the review found behaviour the task needs that no test covers, so the build writes a failing test for each first: ${pending.map(({ text }) => text).join("; ")}`;
}

// The same checks by the stage that made the return: why the stage after it cannot use what it stands with, or null.
const STAGE_HANDOFFS = { "code-scenarios": standingScenariosProblem, "code-tdd": (context) => suiteRedProblem(context) ?? edgeGapsProblem(context) };

// edgeFacts: what edgeGapStates reads (pb's edgeGapFacts), so the send-back names the gaps every other reader names.
export const handoffProblem = (stage, artifactsDir, ledger, edgeFacts) => (Object.hasOwn(STAGE_HANDOFFS, stage) ? STAGE_HANDOFFS[stage]({ artifactsDir, ledger, edgeFacts }) : null);

const attemptCheckpoints = ({ checkpoints = [], stage }) => checkpoints.filter((record) => record.stage === stage.name && record.attempt === stage.attempt);

function checkpointProblem(step, { ledger }) {
  const found = attemptCheckpoints(ledger).some((record) => record.step === step);
  return found ? null : `checkpoint:${step} has no checkpoint at attempt ${ledger.stage.attempt}`;
}

const isAttemptRecord = (record, { name, attempt }) => record?.stage === name && record?.attempt === attempt;

// A green run proves the content it ran on, so a commit that changes it undoes the proof (full-suite.mjs fullRunStanding),
// as a move of the inputs a red one ran under undoes it: a suite to run again at HEAD (MOVED_SUITE), never missing evidence.
export const MOVED_SUITE = /^the \w+ suite ran at \S+, not at HEAD /;
function testsProblem(name, { ledger: { tests, stage }, head, headTree, inputs }) {
  const record = Object.hasOwn(tests, name) ? tests[name] : undefined;
  if (!isAttemptRecord(record, stage)) return `tests:${name} has no run at attempt ${stage.attempt}`;
  if (fullRunStanding(record, record.head, null, inputs) === "failed") return `tests:${name} failed at attempt ${stage.attempt}${Array.isArray(record.shrink) ? `. ${shrinkText(record.shrink)}` : ""}`;
  return fullRunStanding(record, head, headTree, inputs) === "green" ? null : `the ${name} suite ran at ${String(record.head ?? "unknown").slice(0, 7)}, not at HEAD ${String(head).slice(0, 7)} under the guidance, config and pb build of now`;
}

export const perTestOf = ({ tests: { perTest = {} } }, id) => (Object.hasOwn(perTest, id) ? perTest[id] : {});

// tests:cycle is the build end's own fact: pb's testsToRebuild rebuilds every open test, or stops, before the finish reads
// this, over the one test list (renames applied). The finish reads no list of its own for it.
const testsEvidence = (name, context) => (name === "cycle" ? null : testsProblem(name, context));

const PROBLEMS = { artifact: artifactProblem, checkpoint: checkpointProblem, tests: testsEvidence };

function evidenceProblem(entry, context) {
  const [kind, name] = entry.split(":");
  return PROBLEMS[kind](name, context);
}

// Read once per process, like LENS_MAP: the task types a task can state.
const STATED_TYPES = JSON.parse(readFileSync(new URL("../contracts/stages.json", import.meta.url), "utf8")).migratedTypes;

// The steps this stage attempt left out on purpose (skipped-steps.mjs): a task that states its type runs no classifier
// (stated-type.mjs), and a scope that found the work already done plans zero refactor steps, so the apply stage has
// nothing to checkpoint.
export function skippedStepsAt(ledger, artifactsDir, types = STATED_TYPES) {
  const { name } = ledger.stage;
  const planned = name === "code-refactor-apply" ? refactorSteps(artifactsDir, ledger)?.length ?? null : null;
  return skippedSteps(name, { stated: statedOf(ledger, types), refactorSteps: planned });
}

// Everything standing between this attempt and done, so one refusal names it all. A step the stage left out on purpose
// has its reason as its evidence. inputs: the fingerprint of now (fullRunStanding), so a red suite from other inputs runs again.
export function finishProblems(contract, ledger, artifactsDir, head, headTree = null, inputs = undefined) {
  const context = { ledger, artifactsDir, head, headTree, inputs };
  const skips = skippedStepsAt(ledger, artifactsDir, contract.migratedTypes ?? STATED_TYPES);
  const evidence = evidenceFor(contract, ledger.taskType, ledger.stage.name).filter((entry) => skippedStepOf(skips, entry) === null).map((entry) => evidenceProblem(entry, context));
  return [ledger.stage.runId === null ? "the stage has no recorded run" : null, ...evidence].filter((problem) => problem !== null);
}

// ---------- spend ----------

// A sum of tokens is known only while every attempt in it was known. A missing tokensKnown on the sum means no attempt has been counted yet, so it is still known.
const addSpend = ({ agents, tokens, tokensKnown }, attempt) => ({
  agents: agents + attempt.agents,
  tokens: tokens + attempt.tokens,
  tokensKnown: tokensKnown !== false && attempt.tokensKnown === true,
});

const NO_SPEND = { agents: 0, tokens: 0 };

const UNKNOWN_TOKENS = { tokens: 0, tokensKnown: false };
export const unknownSpend = (agents) => ({ agents, ...UNKNOWN_TOKENS });
const UNKNOWN_READ = { ...UNKNOWN_TOKENS, finisher: null };
const TASK_FRAME_END = "The computed task text follows:";
const RUNNER_AGENT = "pairingbuddy:runner";

// The harness indents the computed task text by two spaces; only those lines are the script's own.
function computedLines(content) {
  const text = typeof content === "string" ? content : content.filter(({ type }) => type === "text").map(({ text: part }) => part).join("\n");
  const at = text.indexOf(TASK_FRAME_END);
  if (at < 0) return [];
  return text.slice(at + TASK_FRAME_END.length).split("\n").filter((line) => line.startsWith("  ")).map((line) => line.slice(2));
}

// The harness's own opening turns: the user lines before the agent's first reply. A workflow the user's command started
// relays that request first, so the computed task is the first of them that carries its frame. A later user line (a tool
// result) is the agent's doing, never read.
function runnerLines(dir, metaFile) {
  if (JSON.parse(readFileSync(join(dir, metaFile), "utf8")).agentType !== RUNNER_AGENT) return null;
  const transcript = readFileSync(join(dir, metaFile.replace(/\.meta\.json$/, ".jsonl")), "utf8");
  for (const line of transcript.split("\n")) {
    const entry = JSON.parse(line);
    if (entry.type !== "user") return [];
    const lines = computedLines(entry.message.content);
    if (lines.length > 0) return lines;
  }
  return [];
}

// A file or line that cannot be read or parsed is skipped alone, so it never hides the figure of the others.
const orNull = (read) => {
  try {
    return read();
  } catch {
    return null;
  }
};

// The finishing runner in one transcript's lines: its pb key for this attempt and the tokens it reported (null when it reported none), else null.
function finishingRunnerOf(lines, { name, attempt }) {
  if (!lines.some(isFinishCommand)) return null;
  const finisher = lines.map(returnKeyOf).find((text) => {
    const key = text === null ? null : orNull(() => parseKey(text));
    return key !== null && key.role === "runner" && key.stage === name && key.attempt === attempt;
  });
  if (finisher === undefined) return null;
  const tokens = lines.map(spentTokensOf).find((count) => count !== null) ?? null;
  return { tokens, finisher };
}

// The output tokens and pb key of this attempt's finishing runner, read from the harness transcript and never from a
// model's return. Unknown tokens and a null key unless the transcript folder matches the run and exactly one finishing runner is found.
export function stageSpentRead(ledger) {
  try {
    const { name, attempt, runId, transcriptDir } = ledger.stage;
    if (typeof transcriptDir !== "string" || basename(transcriptDir) !== runId) return UNKNOWN_READ;
    const found = readdirSync(transcriptDir).filter((file) => /^agent-.+\.meta\.json$/.test(file)).flatMap((file) => {
      const lines = orNull(() => runnerLines(transcriptDir, file));
      const runner = lines === null ? null : finishingRunnerOf(lines, { name, attempt });
      return runner === null ? [] : [runner];
    });
    if (found.length !== 1) return UNKNOWN_READ;
    const [{ tokens, finisher }] = found;
    return { ...(tokens === null ? UNKNOWN_TOKENS : { tokens, tokensKnown: true }), finisher };
  } catch {
    return UNKNOWN_READ;
  }
}

const stageEntry = ({ stages, stage }) => stages.find(({ name }) => name === stage.name);

// Closes the active attempt as done or failed. Spend is what happened, so a failed attempt's counts too.
export function closeStage(ledger, status, spent, notes = {}) {
  const { name, attempt } = ledger.stage;
  const entry = stageEntry(ledger);
  const closed = { ...entry, ...notes, name, status, attempt, startedAt: entry?.startedAt ?? ledger.stage.startedAt, spend: addSpend(entry?.spend ?? NO_SPEND, spent) };
  const stages = entry === undefined ? [...ledger.stages, closed] : ledger.stages.map((stage) => (stage === entry ? closed : stage));
  return { ...ledger, stage: { ...ledger.stage, status }, stages, spend: addSpend(ledger.spend, spent) };
}

const spendFigures = ({ agents, tokens, tokensKnown }, more) => ({ agents: agents + more, tokens, tokensKnown: more === 0 && tokensKnown === true });

// The stage and task totals, with an active stage's returns so far, which no closed attempt has counted yet.
export function spendTotals(ledger, artifactsDir) {
  const live = ledger.stage.status === "active" ? returnsAt(artifactsDir, ledger.stage).length : 0;
  return {
    label: SPEND_LABEL,
    stage: { name: ledger.stage.name, ...spendFigures(stageEntry(ledger)?.spend ?? NO_SPEND, live) },
    task: spendFigures(ledger.spend, live),
  };
}

// ---------- the report ----------

const attemptTests = ({ tests, stage }) => Object.entries(tests).filter(([, record]) => isAttemptRecord(record, stage)).map(([key, record]) => ({ key, ...record }));

// Exit codes cannot prove a test failed for the right reason, so the report shows why each one failed (D5). It covers
// every test, at the attempt that proved it, because a re-run proves only what is left.
function redEvidence({ tests: { perTest = {} }, stage: { name } }) {
  return Object.entries(perTest)
    .filter(([, { red }]) => red?.done && red.stage === name)
    .map(([test_id, { red: { attempt, exitCodes, excerpt } }]) => ({ test_id, attempt, exitCodes, excerpt }));
}

// The GREEN run that proved each test passes, shown next to the RED run that proved it failed.
function greenEvidence({ tests: { perTest = {} }, stage: { name } }) {
  return Object.entries(perTest)
    .filter(([, { green }]) => green?.done && green.stage === name)
    .map(([test_id, { green: { attempt, exitCodes, excerpt } }]) => ({ test_id, attempt, exitCodes, excerpt }));
}

// A test that passed at RED after an earlier GREEN, kept with its GREEN skipped: the human should know it never failed.
function coveredEvidence({ tests: { perTest = {} }, stage: { name } }) {
  return Object.entries(perTest)
    .filter(([, { covered }]) => covered?.done && covered.stage === name)
    .map(([test_id, { covered: { attempt, exitCodes, excerpt, after } }]) => ({ test_id, attempt, exitCodes, excerpt, after }));
}

// Every test of the task that an earlier GREEN covered, for pb status.
export const coveredTests = ({ tests: { perTest = {} } }) =>
  Object.entries(perTest).filter(([, { covered }]) => covered?.done).map(([test_id, { covered: { after, sha } }]) => ({ test_id, after, sha }));

// What each lens or refuter of the attempt said it could not read or check: a gap in the review, never a question for the
// human, so the gate does not stop on it. A lens names the review it limits; a return with no not_checked adds nothing.
// A lens part whose words about skipped pieces the coverage record answers (answered) adds nothing: the record's own lines
// say what nobody read.
function reviewLimits(current, returns, answered = []) {
  return current.flatMap(({ role, item }, i) => {
    const said = returns[i].not_checked;
    if (![LENS_ROLE, REFUTER_ROLE].includes(role) || typeof said !== "string" || said.trim() === "") return [];
    if (role === LENS_ROLE && answered.includes(item)) return [];
    const lens = role === LENS_ROLE ? plainName(lensOfPart(item ?? "")) ?? plainName(item ?? "") : undefined;
    const finding = typeof returns[i].finding_id === "string" && returns[i].finding_id !== "" ? returns[i].finding_id : undefined;
    const who = lens !== undefined ? `${lens} review` : finding !== undefined ? `the refuter of finding ${finding}` : "a reviewer";
    return [`${who} could not check: ${said.trim()}`];
  });
}

// A stage wired with no refuter attacks nothing, so the findings it kept were never tested: say so.
function notRefutedLine({ survivors }, { refute }) {
  const none = refute === undefined || refute === "none";
  return none && survivors.length > 0 ? [`${survivors.length} finding${survivors.length === 1 ? " was" : "s were"} not refuted: this stage has no refuter`] : [];
}

function notCovered({ uncovered, gaps }, testRuns, returns, red, lensRan, tokensKnown, limits, reviewSkip = null) {
  const anyLensRan = lensRan || returns.some((artifact) => REPORT_LISTS.some((key) => artifact[key] !== undefined));
  return [
    ...uncovered.map((lens) => `${plainName(lens)} review returned nothing readable in this stage`),
    ...limits,
    ...gaps,
    ...(testRuns.length === 0 || testRuns.some(({ key }) => key === "full") ? [] : ["the full suite did not run in this stage"]),
    ...(anyLensRan ? [] : [reviewSkip === null ? "no lens round ran in this stage" : `no lens round ran in this stage: ${reviewSkip.reason}`]),
    ...(testRuns.length > 0 || red.length > 0 ? ["exit codes show that tests passed or failed, not why: read the excerpts"] : []),
    ...(tokensKnown ? [] : [`${TOKENS_UNIT} are unknown: this stage supplied no budget.spent() figure`]),
  ];
}

const COVERAGE_ROLE = "verify-test-coverage";
const LENS_ROLE = "lens";
const REFUTER_ROLE = "refuter";

// Read once per process: which lenses a stage runs comes from the same map and wiredLensConfig rule the workflow uses.
export const LENS_MAP = JSON.parse(readFileSync(new URL("../contracts/lenses.json", import.meta.url), "utf8"));

// The same merge the workflow runs, over what the tap recorded: a lens with no recorded return is uncovered. A return counts
// for the lens its key names (the tap only files a lens key from a lens agent, and each call's schema pins its own key, so
// a lens agent cannot file under another lens's name through the runtime). Of the rounds recorded for one lens the latest
// speaks, and a return for a lens the stage does not wire is ignored. lensRan is true when the tap recorded a call for at
// least one lens the stage wires, whether or not its return could be read; a recorded key for an unwired lens does not count.
// The run dir holds the artifacts dir's parent: run/task/artifacts -> run.
const runDirOf = (artifactsDir) => dirname(dirname(artifactsDir));

// The corpus the stage used, as pb snapshot writes it into the run dir. Absent leaves the config without one; one that is
// not a list of path strings is refused, since an empty corpus would hide a lens that needs one.
function corpusPaths(artifactsDir) {
  const file = join(runDirOf(artifactsDir), "corpus.json");
  if (!existsSync(file)) return undefined;
  let paths;
  try {
    paths = JSON.parse(readFileSync(file, "utf8"))?.paths;
  } catch (e) {
    throw new Error(`${file} is unreadable: ${e.message}`);
  }
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === "string")) throw new Error(`${file} must hold {"paths": [strings]}`);
  return paths;
}

// pieces: the subject pieces the attempt's review read (subjectPiecesAt). Every part of each lens counts, as in the workflow:
// the parts and the coverage record come from pieceCoverage over the recorded returns, and a part a retry made whole is not
// uncovered.
function mergedLensRound(current, artifactsDir, stageName, lensMap, taskType, pieces = []) {
  const recorded = current.filter(({ role }) => role === LENS_ROLE);
  const config = { ...wiredLensConfig(lensMap, stageName, taskType), corpus: corpusPaths(artifactsDir) };
  const latestOf = (name) => recorded.filter(({ item }) => item === lensSlug(name)).sort((a, b) => b.round - a.round)[0];
  const resultOf = (name) => {
    const latest = latestOf(name);
    return latest === undefined ? null : readReturn(artifactsDir, latest.pbKey);
  };
  const byName = new Map(config.lenses.map((lens) => [lens.name, lens]));
  const coverage = pieceCoverage({ readers: config.lenses.map(({ name }) => name), pieces, resultOf });
  const latestByLens = coverage.parts.map(({ reader, name }) => ({ lens: { ...byName.get(reader), name }, latest: latestOf(name) }));
  const returns = latestByLens.map(({ lens, latest }) => ({ lens, result: latest === undefined ? null : readReturn(artifactsDir, latest.pbKey) }));
  // A verdict counts for the finding its refuter was sent, which its key names as the item. Of the rounds recorded for one
  // finding the latest speaks, even when it is dropped; mergeLensReturns ignores verdicts when the stage does not refute.
  const latestVerdicts = new Map(current.filter(({ role }) => role === REFUTER_ROLE).sort((a, b) => a.round - b.round)
    .map(({ item, pbKey }) => [item, acceptVerdict(item, readReturn(artifactsDir, pbKey))]));
  const verdicts = [...latestVerdicts.values()].filter((verdict) => verdict !== null);
  const merged = mergeLensReturns(returns, config, verdicts);
  const healed = new Set(coverage.healed);
  return { merged: { ...merged, uncovered: merged.uncovered.filter((name) => !healed.has(name)) }, lensRan: latestByLens.some(({ latest }) => latest !== undefined), coverage };
}

// The settled lens round of one stage attempt (survivors, refuted, unrefuted), by the same merge the report uses.
export const lensRoundAt = (artifactsDir, stage, taskType, lensMap = LENS_MAP, ledger = null) =>
  mergedLensRound(returnsAt(artifactsDir, stage), artifactsDir, stage.name, lensMap, taskType, subjectPiecesAt(ledger, stage)).merged;

// Each coverage round returns the gaps it still sees, so the newest round of the attempt speaks for the stage.
function coverageGaps(current, returns) {
  const rounds = current.map((key, i) => ({ ...key, artifact: returns[i] })).filter(({ role, item }) => role === COVERAGE_ROLE && item === null);
  const newest = rounds.sort((a, b) => b.round - a.round)[0];
  return Array.isArray(newest?.artifact.gaps) ? newest.artifact.gaps : [];
}

// The fix attempts of the stage: distinct fix keys across its checkpoints, rollbacks and filed fix returns (an
// artifact-mode fix has no checkpoint, so a kept one shows only as its return), and the lessons its notes hold.
// The rollbacks that count toward the stage's cap. A lint-refused PR draft is no failed fix. A stage run again (a send-back,
// a redo, a restart after a stop) starts over: its earlier attempts' fixes are put away under rollback refs, and the code
// they were tried on has moved. Live, 2026-12-08: five rollbacks of a first safety-net attempt, made on a suite already
// red, left the seventh attempt one try, and its real findings were left as is.
// With sinceKept, only the rollbacks since the last kept fix count: a kept fix closed its group's findings, which is
// progress, so the undos before it no longer count toward the cap (shared-node/limits.mjs stallAfter). artifactsDir: where
// an artifact-mode fix, which has no checkpoint, shows as kept by its return; undoing: the fix being rolled back now.
export function rolledBackCount(ledger, stage, { sinceKept = false, artifactsDir = null, undoing = null } = {}) {
  const ofAttempt = (key) => parseKey(key).stage === stage && (ledger.stage?.name !== stage || parseKey(key).attempt === ledger.stage.attempt);
  const rollbacks = (ledger.fixes?.rollbacks ?? []).filter((r) => r.kind !== "lint" && ofAttempt(r.key));
  if (!sinceKept) return rollbacks.length;
  const undone = new Set([...(ledger.fixes?.rollbacks ?? []).map(({ key }) => key), undoing]);
  const kept = [...(ledger.checkpoints ?? []).filter(({ step }) => step === "fix").map(({ key }) => key), ...(artifactsDir === null ? [] : fixReturnKeys(artifactsDir, stage))];
  const lastKept = Math.max(0, ...kept.filter((key) => ofAttempt(key) && !undone.has(key)).map((key) => parseKey(key).round));
  return rollbacks.filter((r) => parseKey(r.key).round > lastKept).length;
}

// The fixes of the stage's standing run, in the one stall rule's terms (shared-node/limits.mjs): how many it tried, kept or
// undone; how many were undone since its last kept fix, the count pb rollback stops fixing on; and that limit, STALL_AFTER.
// A run that starts over (a send-back, a redo, a restart after a stop) puts the earlier runs' fixes away, so they count
// neither here nor toward the stall. Live: "fixes: 4 tried" beside a limit of 3, counting the fixes of every run.
export function fixesOf(ledger, artifactsDir) {
  const { name, attempt } = ledger.stage;
  const ofRun = (key) => parseKey(key).stage === name && parseKey(key).attempt === attempt;
  // pb rollback refuses any non-fix key, so every rollback key is a fix key.
  const keys = [...(ledger.checkpoints ?? []).filter(({ step }) => step === "fix").map(({ key }) => key),
    ...(ledger.fixes?.rollbacks ?? []).map(({ key }) => key),
    ...fixReturnKeys(artifactsDir, name)].filter(ofRun);
  const notes = join(dirname(artifactsDir), "notes", `${name}.md`);
  return { attempts: new Set(keys).size, rolledBack: rolledBackCount(ledger, name, { sinceKept: true, artifactsDir }), stallAfter: STALL_AFTER, lessons: existsSync(notes) ? parseFixNotes(readFileSync(notes, "utf8")) : [] };
}

const COURSE_CHECKER_ROLE = "course-checker";

// A survivor whose fix a course checker judged better than before is reported as fixed; any other survivor is left as it was.
// One whose fix was rolled back is reported as rolled back: its course checker shares the fix's item, and the ledger holds that rollback.
// A break the scope review found joined the scope (scopeBreaks): the refactor fixes it, so it is to fix, never left as is.
function withOutcome(survivor, current, returns, ledger) {
  if (ledger.stage?.name === SCOPE_STAGE && isBreak(survivor)) return { ...survivor, outcome: "to fix" };
  const rolledBackItems = (ledger.fixes?.rollbacks ?? []).map(({ key }) => parseKey(key).item);
  const rolledBack = current.some(({ role, pbKey }, i) => role === COURSE_CHECKER_ROLE && returns[i].finding_id === survivor.id && rolledBackItems.includes(parseKey(pbKey).item));
  if (rolledBack) return { ...survivor, outcome: "rolled back" };
  const fixed = current.some(({ role }, i) => role === COURSE_CHECKER_ROLE && returns[i].finding_id === survivor.id && returns[i].verdict === "better");
  return { ...survivor, outcome: fixed ? "fixed" : "left as is" };
}

// Built from what was recorded, never from a model's summary of it. A coverage check is no lens round, so its gaps join
// the lists apart from the lens returns.
// lensMap is a test seam: production passes none and gets contracts/lenses.json.
export function buildReport(ledger, artifactsDir, lensMap = LENS_MAP) {
  const { name, attempt, runId } = ledger.stage;
  const current = returnsAt(artifactsDir, ledger.stage);
  const returns = current.map(({ pbKey }) => readReturn(artifactsDir, pbKey) ?? {});
  const lensReturns = returns.filter((_, i) => ![COVERAGE_ROLE, LENS_ROLE, REFUTER_ROLE].includes(current[i].role));
  const found = Object.fromEntries(REPORT_LISTS.map((key) => [key, lensReturns.flatMap((artifact) => artifact[key] ?? [])]));
  const { merged, lensRan, coverage } = mergedLensRound(current, artifactsDir, name, lensMap, ledger.taskType, subjectPiecesAt(ledger, ledger.stage));
  // A review of a step the stage left out on purpose had nothing to read: it is not uncovered, and the skip's reason is
  // the report's evidence for it.
  const skips = skippedStepsAt(ledger, artifactsDir);
  const reviewSkip = reviewSkipOf(skips);
  const uncovered = reviewSkip !== null && !lensRan ? [] : merged.uncovered;
  const lists = {
    ...found,
    survivors: [...found.survivors, ...merged.survivors].map((survivor) => withOutcome(survivor, current, returns, ledger)),
    refuted: [...found.refuted, ...merged.refuted],
    unrefuted: [...found.unrefuted, ...merged.unrefuted],
    uncovered: [...found.uncovered, ...uncovered],
    // The lenses that said they could not see what they were asked to review: G:task-end holds the task as not reviewed.
    unreviewed: merged.unreviewed ?? [],
    gaps: [...found.gaps, ...coverageGaps(current, returns)],
  };
  const { finisher, ...spent } = stageSpentRead(ledger);
  const finisherUncounted = finisher !== null && !current.some(({ pbKey }) => pbKey === finisher);
  const tests = attemptTests(ledger);
  const red = redEvidence(ledger);
  const ambiguities = current.map(({ pbKey }, i) => ({ key: pbKey, ambiguity: returns[i].ambiguity ?? "" })).filter(({ ambiguity }) => ambiguity !== "");
  return {
    stage: name,
    attempt,
    runId,
    ran: {
      returns: current.map(({ pbKey }) => pbKey),
      tests,
      checkpoints: attemptCheckpoints(ledger),
      voided: stageReturns(artifactsDir, name).filter((key) => key.attempt < attempt).map(({ pbKey }) => pbKey),
    },
    ...lists,
    ambiguities,
    fixes: fixesOf(ledger, artifactsDir),
    redEvidence: red,
    greenEvidence: greenEvidence(ledger),
    covered: coveredEvidence(ledger),
    notCovered: notCovered(lists, tests, lensReturns, red, lensRan, spent.tokensKnown, [...coverage.lines, ...reviewLimits(current, returns, coverage.answered), ...notRefutedLine(merged, wiredLensConfig(lensMap, name, ledger.taskType))], reviewSkip),
    skipped: skips.map(({ step, reason }) => ({ step, reason })),
    spend: { agents: current.length + (finisherUncounted ? 1 : 0), agentsSource: finisherUncounted ? "recorded returns, and the runner that ran stage finish" : "recorded returns", ...spent, tokensUnit: TOKENS_UNIT },
  };
}

// Built from the report by code, never from a model, and it carries no finding content: names, models and counts only.
export function lensRecordOf(ledger, report, lensMap = LENS_MAP) {
  const { name: stage, attempt } = ledger.stage;
  return {
    stage,
    attempt,
    lenses: wiredLensConfig(lensMap, stage, ledger.taskType).lenses.map(({ name, model }) => ({ name, model })),
    survivors: report.survivors.length,
    refuted: report.refuted.length,
    unrefuted: report.unrefuted.length,
    uncovered: report.uncovered,
    unreviewed: report.unreviewed ?? [],
  };
}

export function writeReport(path, report) {
  const temp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temp, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(temp, path);
}

// The report of this attempt, or null when none is on file.
export function readReportOf(path, { name, attempt }) {
  try {
    const report = JSON.parse(readFileSync(path, "utf8"));
    return report?.stage === name && report?.attempt === attempt ? report : null;
  } catch {
    return null;
  }
}
