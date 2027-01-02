// Gates: which gate is due, why it must ask, and what counts as passing it. The policy itself is
// recorded by the gate hook and read here from the ledger, so no caller can supply it. Node built-ins only.
import { STRUCTURE, holdFrom, workRoute } from "./auto-route.mjs";
import { autoRunOf } from "./auto-mode.mjs";
import { VOIDED_PUBLISH_LEAD, withdrawnAtHead } from "./parked-view.mjs";
import { handDoneTitles } from "./plan.mjs";
import { unitPlanTasks } from "./next-unit.mjs";
import { configFileOf, planFileOf } from "./plan-store.mjs";
import { notPostedLine, postableComment, toPostLine } from "./pr-comment.mjs";
import { boundedQuestion, folded } from "./bounded-ask.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { REDO_STATUS, graphFor, isVoidedAttempt, returnFileKey, withStageStatus } from "./stages.mjs";
import { buildFindingId, buildKey } from "./keys.mjs";
import { LENS_MAP, isBreak, keptIntakeReturn, lensRoundAt, readReturn, refactorSteps, returnsAt } from "./stage-run.mjs";
import { statedOf, statedType } from "./stated-type.mjs";
import { reviewSkipOf, skippedSteps } from "./skipped-steps.mjs";
import { typedRule } from "./typed-answer.mjs";
import { acceptVerdict, findingOutcomes, lensOfFinding, lensOfPart, settleLensRound } from "./lens-merge.mjs";
import { defectFindings } from "./draft-defects.mjs";
import { isPassed } from "./gate-passed.mjs";
import { structureGaps } from "./edge-behaviour.mjs";
import { flakyTestName } from "./flaky.mjs";
import { forYou, plainName } from "./plain-names.mjs";
import { unitPbGaps } from "./pb-gaps.mjs";
import { HUMAN_STOPPED } from "./stop-codes.mjs";
import { GitConfigRefused, gitConfigPath, readGitConfig } from "./gitconf.mjs";
import { isRefreshRun } from "./ledger.mjs";
import { needsTestSelection } from "./stage-graph.mjs";
import { ARTIFACT_PRODUCERS, currentVersionKey } from "./standing-scenarios.mjs";
import { cycleDoubtSettled } from "./build-pass.mjs";
import { readTestConfig, selectorAdvice } from "./test-run.mjs";
import { targetBranch, unitHasLensRecords, handResolved } from "./publish.mjs";
import { headOf, treeOfCommit } from "./checkpoint.mjs";
import { fullRunStanding } from "./full-suite.mjs";
import { laterFixJudge, placeOf } from "./stale-findings.mjs";
import { baseRefOf, changeIdOf, changeMoveReason, rewrittenBranch } from "./approval-carry.mjs";
import { handledQuestions, likelySettledQuestions, pbDecisions, publishQuestionCount, publishQuestions, taskTitle } from "./questions.mjs";
import { failedFinalChecks } from "./final-check-results.mjs";
import { settledLine } from "./needs-you.mjs";
import { defectsLeft, findingPrint, followUpName, followUpNote, followUpPlace, goneNote, inScope, leftNote, outsideNote, publishDefectDecision, reworkDecision, samePrint } from "./rework-limits.mjs";
import { gitLooker, standingSplit } from "./finding-standing.mjs";
import { chainOf, readReworkLedger, ledgerKeyOf } from "./rework-ledger.mjs";
import { parsePlan } from "./plan.mjs";
import { notesOf, pbConfigChanges } from "./human-queue.mjs";
import { readQueue } from "./unit-files.mjs";
import { isKnownConfig, recordConfigChange } from "./config-known.mjs";
import { PrLintConfigRefused } from "./pr-lint.mjs";
import { PrLintRunRefused, isRefreshSubject, prBodyPath, prLintPath, readDraftArtifact, readPrSubject, readUnit, runPrLint, sha256 } from "./pr-lint-run.mjs";

export { isPassed };

const HUMAN_SOURCES = ["human", "human-cli"];
const REPORT_LISTS = ["survivors", "gaps", "uncovered", "unrefuted"];

export const GATE_OPTIONS = [
  { label: "approve", description: "Yes, carry on." },
  { label: "redo", description: "No, do that step again." },
  { label: "stop", description: "Stop the run here." },
];

export const PUBLISH_GATE = "G:publish";

// Publish is held while a tracked file holds a conflict marker, or while a base merge's Mend has not ended (pendingMerges:
// { sha, target, files }, files [] once its markers are gone). Pure: { files, merges, reason }, or null when nothing holds it.
export function conflictPublishHold({ markedFiles = [], pendingMerges = [] }) {
  const files = [...new Set([...pendingMerges.flatMap((merge) => merge.files ?? []), ...markedFiles])];
  if (files.length === 0 && pendingMerges.length === 0) return null;
  const merges = pendingMerges.map(({ sha, target }) => `the merge of ${target} at ${String(sha).slice(0, 7)}`);
  const reason = `${files.length > 0 ? `conflict markers are left in ${files.join(", ")}` : "no Mend task has ended yet for the conflicts"}${merges.length > 0 ? ` from ${merges.join(" and ")}` : ""}, and a branch never goes out with them`;
  return { files, merges: pendingMerges, reason };
}
export const PUBLISH_LABEL = "publish";
export const KEEP_LOCAL_LABEL = "keep local";
export const KEEP_LOCAL = "keep-local";

const PUBLISH_OPTIONS = [
  { label: PUBLISH_LABEL, description: "Yes, push the branch and send the pull request." },
  { label: KEEP_LOCAL_LABEL, description: "No, keep the commits here and publish nothing." },
  { label: "redo", description: "No, rewrite the pull request first." },
];

// With a comment to post, the publish choice says so: pb posts it under the human's account.
const PUBLISH_WITH_COMMENT = { label: PUBLISH_LABEL, description: "Yes, push the branch, send the pull request and post the comment above as you." };
const REFRESH_WITH_COMMENT = { label: PUBLISH_LABEL, description: "Yes, update the pull request and post the comment above as you." };

// Files resolved by hand in a merge of the base hold G:publish (publish.mjs handResolved): beside publishing them as they
// are, the human may have pb review them first (unit-end.mjs mergeReviewTask). The answer records no approval: the run
// asks for the review (ledger mergeReview), and the question comes back once it ends.
export const REVIEW_FIRST_LABEL = "review first";
const REVIEW_FIRST = { label: REVIEW_FIRST_LABEL, description: "No, have pb review the files resolved by hand in the base merge first; this question comes back after." };

// Code defects the pull request drafter found that still stand (openDraftDefects) hold G:publish: the human is offered their
// rework first, before publishing. The answer records no approval: the run asks for the rework (ledger defectRework), pb
// gate eval queues it as a rework task of the unit, and the question comes back once the rework is done.
export const REWORK_FIRST_LABEL = "rework first";
const REWORK_FIRST = { label: REWORK_FIRST_LABEL, description: "No, have pb fix the likely defects the drafter found first; this question comes back after." };

const optionsOf = (gate, { facts = {}, refresh = false } = {}) => {
  if (gate !== PUBLISH_GATE) return GATE_OPTIONS;
  const review = facts.reviewMerge === true ? [REVIEW_FIRST] : [];
  const rework = Array.isArray(facts.defects) && facts.defects.length > 0 ? [REWORK_FIRST] : [];
  if (postableComment(facts.coordination) === null || facts.commented === true) return [...rework, ...PUBLISH_OPTIONS, ...review];
  return [...rework, refresh ? REFRESH_WITH_COMMENT : PUBLISH_WITH_COMMENT, ...PUBLISH_OPTIONS.slice(1), ...review];
};

// After a human's stop at a gate, the question that asks them whether to go on: the way past their own stop, asked in the
// session, so no one types a ! line. needsHuman.wait marks it, so the tap records it as this wait, never as the gate's answer.
export const GO_ON_WAIT = "go-on";
export const GO_ON_LABEL = "Go on";
export const STAY_STOPPED_LABEL = "Stay stopped";

export const goOnQuestion = (gate) => ({
  question: `You stopped the run at ${plainName(gate) ?? gate}. Go on from there?`,
  header: "Go on?",
  options: [
    { label: GO_ON_LABEL, description: "Approve that step and lift your stop." },
    { label: STAY_STOPPED_LABEL, description: "Keep the run stopped." },
  ],
  multiSelect: false,
});

// The first sentence of a model's text, ending in a stop, or null when there is no text.
export function firstSentence(text) {
  if (typeof text !== "string" || text.trim() === "") return null;
  const sentence = text.trim().split(/(?<=[.!?])\s+/)[0].replace(/\s+/g, " ");
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function typeLines({ taskType, facts }) {
  const type = plainName(taskType ?? "");
  if (type === undefined) return [];
  const gist = firstSentence(facts.rationale);
  return [`Task type: ${type}.${gist === null ? "" : ` ${gist}`}`];
}

const counted = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// A list kept readable in a terminal (bounded-ask.mjs folded), its rest in the full question file.
const MAX_LIST_ROWS = 12;

const MAX_SCENARIOS = 15;

// Every scenario with its tests when they all fit the list's rows; otherwise one line per scenario with its test count, so no
// scenario is cut off part way through its tests.
function scenarioLines({ facts: { scenarios, finalChecks, family }, fullAt }) {
  if (!Array.isArray(scenarios) || scenarios.length === 0) return [];
  return [...testLines(scenarios, fullAt), ...familyLines(family, fullAt), ...finalCheckLines(finalChecks, fullAt)];
}

const MAX_FAMILY = 5;

// A bug fix is fixed twice: after its tests, the other places the same mechanism can fail, which the tests cover too, or
// why the search found none. Nothing for a task with no family.
function familyLines(family, fullAt) {
  if (family === undefined || family === null || !Array.isArray(family.members)) return [];
  if (family.members.length === 0) return typeof family.none === "string" ? [`Same bug elsewhere: none found. ${family.none}`] : [];
  const rows = family.members.map(({ site, why }) => `- ${site}: ${why}`);
  return [`Same bug elsewhere, tested too (${family.members.length}):`, ...folded(rows, MAX_FAMILY, fullAt, (n) => ` ${n === 1 ? "place" : "places"}`)];
}

// One final check per row: what it shows, then its command and why it is no test, when given.
const finalCheckRow = ({ description, command, why, person }) => `- ${description}${command ? `: ${command}` : ""}${person ? ` (needs a person${why ? `: ${why}` : ""})` : why ? ` (${why})` : ""}`;

// The checks no test can show, after the tests: pb runs each before the pull request, and lists one that needs a person in
// its How to test locally.
function finalCheckLines(finalChecks, fullAt) {
  if (!Array.isArray(finalChecks) || finalChecks.length === 0) return [];
  return [`Final checks, not built as tests (${finalChecks.length}): pb runs each before the pull request, and one that needs a person goes in its How to test locally:`, ...folded(finalChecks.map(finalCheckRow), MAX_FINAL_CHECKS, fullAt, (n) => ` ${n === 1 ? "final check" : "final checks"}`)];
}

const MAX_FINAL_CHECKS = 5;

// The checks pb did not run before the draft, at G:publish: a note each, never a reason to ask. The human can still have
// them run first by saying so.
function localCheckLines(finalChecks, fullAt) {
  const local = (Array.isArray(finalChecks) ? finalChecks : []).filter(({ result }) => result === "not run");
  return folded(local.map(({ description, id }) => `Not run by pb, steps in the body's How to test locally: ${doubtText(description ?? id)}. Publish as it is, or tell the session to run it first.`), MAX_FINAL_CHECKS, fullAt);
}

// A question's two options when the first asks pb to act: the act goes with it in data, so picking it always runs (answerAct),
// and the second is declared to keep the work as it is (keep), so picking it adds no decision gap (task-decision.mjs).
export function acting(yes, no, act) {
  return { options: [yes, no], act: { answer: yes, ...act }, keep: no };
}
const REWORK_ACT = { does: "rework" };
const REWORK_THEM = acting("Rework them in this unit", "Leave them as they are", REWORK_ACT);

function testLines(scenarios, fullAt) {
  const tests = scenarios.reduce((sum, { tests: cases }) => sum + cases.length, 0);
  const rows = scenarios.flatMap(({ description, tests: cases }) => [`- ${description}`, ...cases.map((test) => `    - ${test}`)]);
  const shown = fullAt === null || rows.length <= MAX_LIST_ROWS ? rows : folded(scenarios.map(({ description, tests: cases }) => `- ${description} (${counted(cases.length, "test")})`), MAX_SCENARIOS, fullAt, (n) => ` ${n === 1 ? "scenario" : "scenarios"}`);
  return [`Scenarios (${counted(scenarios.length, "scenario")}, ${counted(tests, "test")}):`, ...shown];
}

const MAX_FILES = 5;

// The fold goes last, so the path it names ends the line and a terminal can open it.
function builtLine({ files, tests, passing }, fullAt) {
  const listed = Array.isArray(files) && files.length > 0;
  const more = listed && fullAt !== null ? files.length - MAX_FILES : 0;
  const shown = listed ? (more > 0 ? files.slice(0, MAX_FILES) : files).join(", ") : null;
  const run = [...(tests > 0 ? [counted(tests, "test")] : []), ...(passing === true ? [tests > 0 ? "all passing" : "the full test suite passes"] : [])].join(", ");
  const parts = [shown, run === "" ? null : run].filter((part) => part !== null);
  if (parts.length === 0) return [];
  return [more > 0 ? `Built: ${parts.join("; ")}; + ${counted(more, "more file", "more files")}: ${fullAt}` : `Built: ${parts.join("; ")}.`];
}

// A full suite that checked no lint is said so, since "all passing" alone reads as a clean build.
const lintLine = (note) => (typeof note === "string" && note !== "" ? [`Lint: ${note.replace(/[.\s]+$/, "")}.`] : []);

// The failures the task's baseline already had, which the run did not count: shown, so the human still sees them.
const preexistingPart = ({ runner, failures, broken }) => (broken ? `runner ${runner} could not run` : `runner ${runner}, ${counted(failures.length, "test")}`);
const preexistingLine = (rows) => (Array.isArray(rows) && rows.length > 0 ? [`Failing before this task or on a program this machine lacks, so not counted: ${rows.map(preexistingPart).join("; ")}.`] : []);

// The tests that failed and then passed on the same code, which the run did not count: named, so the human can fix them.
const FLAKY_NAMES_SHOWN = 3;
const flakyPart = ({ runner, tests }) => {
  const names = tests.map(flakyTestName);
  const shown = names.slice(0, FLAKY_NAMES_SHOWN).join(", ") + (names.length > FLAKY_NAMES_SHOWN ? `, + ${names.length - FLAKY_NAMES_SHOWN} more` : "");
  return `runner ${runner}, ${counted(names.length, "test")} (${shown})`;
};
const flakyLine = (rows) => (Array.isArray(rows) && rows.length > 0 ? [`Flaky, so not counted: they failed and then passed on the same code: ${rows.map(flakyPart).join("; ")}.`] : []);

function reviewLine(outcomes) {
  if (!Array.isArray(outcomes)) return [];
  if (outcomes.length === 0) return ["Review: no issues."];
  const count = (outcome) => outcomes.filter((each) => each === outcome).length;
  const notReal = count("not a real problem");
  return [`Review: ${counted(outcomes.length, "issue")}, ${count("fixed")} fixed, ${count("left as is")} left as is${notReal > 0 ? `, ${notReal} not a real problem` : ""}.`];
}

// The goal check's first finding, with how many more there are; the full question file lists them all. A check with
// nothing to say gives no line.
function goalCheckLine(findings, fullAt) {
  if (!Array.isArray(findings) || findings.length === 0) return [];
  if (fullAt === null) return ["Goal check:", ...findings.map(({ gist, outcome }) => `- ${gist} (${outcome})`)];
  const [{ gist, outcome }] = findings;
  return [findings.length > 1 ? `Goal check: ${gist} (${outcome}); + ${findings.length - 1} more: ${fullAt}` : `Goal check: ${gist} (${outcome}).`];
}

const trimmed = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

// The goal's first sentence, whole: the question box wraps it. The full question file holds the whole goal.
// Each final check the session ran and recorded (pb final-check), newest result per id, with its note on one line.
function ranFinalCheckLines(finalChecks) {
  if (!Array.isArray(finalChecks)) return [];
  return finalChecks.map(({ id, result, note }) => `Final check ${id} ${result === "fail" ? "failed" : "passed"}: ${String(note).trim().replace(/\s+/g, " ")}`);
}

function taskEndLines({ facts, fullAt }) {
  const goal = fullAt === null ? trimmed(facts.goal) : firstSentence(facts.goal);
  return [...(goal === null ? [] : [`Goal: ${goal}`]), ...builtLine(facts, fullAt), ...ranFinalCheckLines(facts.finalChecks), ...preexistingLine(facts.preexisting), ...flakyLine(facts.flaky), ...lintLine(facts.lint), ...reviewLine(facts.review), ...unfixedLines(facts.unfixed), ...goalCheckLine(facts.goalCheck, fullAt)];
}

// The real problems the review could not fix, each named, and what the two answers do with them.
function unfixedLines(gists) {
  if (!Array.isArray(gists) || gists.length === 0) return [];
  return ["Not fixed:", ...gists.map((gist) => `- ${gist}`), "Approve only to accept these as they are. Redo runs the review again with fresh fix tries."];
}

const isHeading = (line) => /^#{1,6}\s/.test(line.trim());
const SUMMARY_HEADING = /^#{1,6}\s+summary\s*$/i;

// The rows' paragraphs, each on one line with its heading lines dropped, so a heading is never the paragraph shown.
const paragraphsOf = (rows) => rows.join("\n").split(/\n\s*\n/).map((part) => part.split("\n").filter((line) => line.trim() !== "" && !isHeading(line)).join(" ").replace(/\s+/g, " ").trim()).filter(Boolean);

// The Summary section's first paragraph, whole, or the body's first paragraph when it has no Summary to read.
function summaryOf(body) {
  const rows = body.split(/\r?\n/);
  const at = rows.findIndex((row) => SUMMARY_HEADING.test(row.trim()));
  const end = at === -1 ? -1 : rows.findIndex((row, i) => i > at && isHeading(row));
  const section = at === -1 ? [] : rows.slice(at + 1, end === -1 ? undefined : end);
  return paragraphsOf(section)[0] ?? paragraphsOf(rows)[0] ?? null;
}

// A pull request body does not fit a question box: the question gives its summary and the file that holds it whole, the
// exact body that goes out. With no body file to name, the full question file holds the body. The full question file
// (fullAt null) holds the body as written.
function bodyRows(body, fullAt, bodyAt) {
  if (typeof body !== "string") return [];
  if (fullAt === null) return trimmed(body) === null ? [] : [trimmed(body)];
  const summary = summaryOf(body);
  return summary === null ? [] : [summary, `Full description: ${bodyAt ?? fullAt}`];
}

// The comment pb would post as the human, whole on one line: what is not shown here is never posted. It is not posted yet
// when the human reads this, so it reads as what will be posted; on a pull request pb posts no comment on, as not posted.
// A drafter's note to pb or the human is never posted; the human still sees it here, marked so.
const oneLine = (text) => text.trim().replace(/\s+/g, " ");
const noteRow = (text) => (typeof text === "string" && text.trim() !== "" ? [`Note from the drafter, not posted: ${oneLine(text)}`] : []);
const commentRows = (coordination, drafterNotes, commented) => {
  const comment = postableComment(coordination);
  const row = comment === null ? noteRow(coordination) : [commented ? notPostedLine(comment) : toPostLine(comment)];
  return [...row, ...noteRow(drafterNotes)];
};

// A likely defect the drafter found in the code, one line each, where it is: the human judges the rework by it.
const defectRows = (defects, fullAt) => (Array.isArray(defects) && defects.length > 0 ? folded(defects.map((gist) => `Likely defect the drafter found: ${doubtText(gist)}`), MAX_DOUBTS, fullAt) : []);

const publishLines = ({ facts: { title, body, bodyAt, coordination, drafterNotes, commented, finalChecks, defects }, fullAt }) => [...(typeof title === "string" ? [`Pull request: ${title}`] : []), ...bodyRows(body, fullAt, bodyAt), ...defectRows(defects, fullAt), ...commentRows(coordination, drafterNotes, commented === true), ...localCheckLines(finalChecks, fullAt)];

// "it" needs the title line before it to name the pull request.
function publishAsk(refresh, titled) {
  if (titled) return refresh ? "Update it?" : "Open it?";
  return refresh ? "Update the pull request?" : "Open the pull request?";
}

// What each gate asks the human, in plain words. The header is AskUserQuestion's chip, so it stays within 12 characters.
// A gate with `lines` opens with its subject and the facts to judge it by, then the why line, then asks, one line each.
const GATE_ASKS = {
  "G:type": { header: "Task type", lines: typeLines, ask: ({ taskType }) => (plainName(taskType ?? "") === undefined ? "Is the task type right?" : "Is that the right type?") },
  "G:scenarios": { header: "Scenarios", lines: scenarioLines, ask: () => "Start building these?" },
  "G:scope": { header: "Tidy-up", ask: () => "Is this the right list to tidy up?" },
  "G:task-end": { header: "Task done", lines: taskEndLines, ask: () => "Is the task done?" },
  "G:unit": { header: "Experiment", ask: () => "Is this experiment done?" },
  [PUBLISH_GATE]: { header: "Publish", lines: publishLines, ask: ({ refresh, facts }) => publishAsk(refresh, typeof facts.title === "string") },
};

// A gate the table does not know, such as one a test contract adds.
const OTHER_ASK = { header: "Your OK", ask: () => "Can the run go on?" };

// Why the gate asks, in plain words, from the reason askReason gave. Auto mode being off is the usual case, not news, so it says nothing.
const PLAIN_WHYS = [
  [/^it is a decide gate/, "This step always asks you."],
  [/^no classifier reports certain/, "The check was not sure, so it asks you."],
  [/^(no gate policy is recorded|the gate policy is )/, ""],
  [/^the classifier does not report certain/, "The classifier was not sure of the type."],
  [/^the classification lens has an open finding/, "A reviewer doubts the task type."],
  [/no selector_template/, (reason) => selectorWhy(reason)],
  [/^the scope lens found/, "A reviewer doubts the tidy-up fits the goal."],
  [/^the run stopped/, "The run stopped and needs you."],
  [/config hash changed during the run$/, "A config file changed during the run."],
  [/open ambiguity/, "A step was unsure about something."],
  [/^a decide finding survived/, "A review found something only you can decide."],
  [/^a lens is uncovered/, "One review did not get done."],
  [/^an unrefuted high-severity finding/, "A serious review finding is still open."],
  [/could not see what (it was|they were) asked to review/, "A review could not see what it was asked to check, so the task was not reviewed there. Approve only to accept it unreviewed; redo runs the review again."],
  [/^the refactoring left \d+ refactoring steps? undone/, "Some refactoring steps could not land: each was refused on every try and put away, or asked a question instead of making its change. Approve to end the task without them, or tell the session what to change."],
  [/^the review left \d+ real problems? unfixed/, "The review found real problems it could not fix. Approve only to accept them as they are; redo runs the review again with fresh fix tries."],
  [/cannot be read$/, "A step's result could not be read."],
  [/approval no longer holds/, (reason) => `Something changed since your last OK: ${reason.replace(/^.*approval no longer holds: /, "")}.`],
  [/^the PR lint /, "The pull request text has not passed its checks."],
  [/^the pull request drafter found/, "The pull request drafter found likely defects in the code, which a check upheld. Pick rework first to have pb fix them before the pull request goes out."],
  [/^a pull request refresh is approved by a human/, "Updating a pull request always asks you."],
  [/^no lens record yet for the safety net/, "Not every task has had its safety-net review."],
  [/^questions for you are open/, "Doubts were set aside for you while the run went on."],
  [/^the rework limits left notes for your review/, "The unit's reworks reached their limits, so pb set what they left down as notes for you. Approve to publish with them, or tell the session what to rework."],
  [/^a config change waits for your answer/, (reason) => `The session proposed a config change while the run went on, which waits for your answer: ${reason.replace(/^a config change waits for your answer: /, "")}.`],
];

// Names the runners a reason says lack selector_template, and the one fix: the run cannot build a test without it.
function selectorWhy(reason) {
  const named = /^runners? (.+?) (?:has|have) no selector_template/.exec(reason);
  if (named === null) return "A test runner can't run one test on its own: add a selector_template to it in .pairingbuddy/test-config.json, and the run asks you to accept the change.";
  const many = named[1].includes(",");
  return many
    ? `Runners ${named[1]} can't run one test on their own: add a selector_template to each in .pairingbuddy/test-config.json, and the run asks you to accept the change.`
    : `Runner ${named[1]} can't run one test on its own: add a selector_template to it in .pairingbuddy/test-config.json, and the run asks you to accept the change.`;
}

const plainWhy = (reason) => {
  const why = PLAIN_WHYS.find(([pattern]) => pattern.test(reason))?.[1];
  if (why === undefined) return forYou(reason);
  return typeof why === "function" ? why(reason) : why;
};

const AMBIGUITY_REASON = /open ambiguity/;
// G:publish asking the doubts the unit collected (queueReason).
const QUESTIONS_REASON = /^questions for you are open: \d+$/;

// The open doubts a question shows: the facts' doubts when the gate asks over them, else none.
export const questionDoubts = (reason, { doubts } = {}) => ((AMBIGUITY_REASON.test(reason) || QUESTIONS_REASON.test(reason)) && Array.isArray(doubts) && doubts.length > 0 ? doubts : null);

// A doubt whole on one line: the question box wraps a long line, and a cut sentence cannot be judged.
const doubtText = (ambiguity) => ambiguity.trim().replace(/\s+/g, " ");

const MAX_DOUBTS = 3;

// Where pb gate eval writes the full question, under the target project's root.
export const QUESTION_FILE = ".pairingbuddy/run/question.md";

// The step name a lens or refuter doubt carries: the human needs no word for how the review was split up.
export const REVIEWER = "a reviewer";

// A question the unit kept for G:publish also names the task that raised it, as its doubts come from many tasks.
const doubtLine = ({ step, ambiguity, task: whole }) => {
  const task = whole ? taskTitle(whole) : whole;
  if (step === REVIEWER) return `A reviewer was unsure${task ? ` (${task})` : ""}: ${doubtText(ambiguity)}`;
  return `Unsure (${step}${task ? `, ${task}` : ""}): ${doubtText(ambiguity)}`;
};

const doubtLines = (doubts, fullAt) => folded(doubts.map(doubtLine), MAX_DOUBTS, fullAt);

// At G:type, a classifier that was not certain and named its doubt: the doubt itself, so the human knows what to judge.
const UNSURE_CLASSIFIER = /^the classifier does not report certain/;
const unsureClassifier = (gate, reason, { ambiguity }) =>
  gate === "G:type" && UNSURE_CLASSIFIER.test(reason) && typeof ambiguity === "string" && ambiguity.trim() !== ""
    ? `The classifier was not sure: ${doubtText(ambiguity)}`
    : null;

// The ask, turned so the human knows they decide over the doubts.
const despite = (asked, doubts) => `${asked.replace(/\?$/, "")} despite ${doubts.length === 1 ? "this" : "these"}?`;

// The question's lines, then its ask. fullAt null gives the full question file's lines: no list folds.
// The unit's questions the human already answered (pb human answer, from /pb-questions): G:publish lists them as handled, each
// with its answer, and asks only the open ones.
const handledLine = ({ task, ambiguity, answer, answeredBy }) => `Answered by ${answeredBy === "pb" ? "pb" : "you"}${task ? ` (${task})` : ""}: ${doubtText(ambiguity)} → ${doubtText(answer)}`;
// The unfixed findings the triage accepted with a note (a local quality point, or a repeat of a fixed one): never asked,
// but listed here, so the human sees every finding before the pull request goes out.
const acceptedLine = ({ task, finding, note }) => `Accepted without asking${task ? ` (${task})` : ""}: ${doubtText(finding)}: ${doubtText(note)}`;
// The notes the rework limits left (shared-node/rework-limits.mjs): never reworked on their own, listed for the human.
const noteLine = ({ task, note }) => `Open note${task ? ` (${task})` : ""}: ${doubtText(note)}`;
// A config change pb applied in the unit (approval-summary.mjs): the run went on with it, and the human keeps or reverses it.
const changeLine = (summary) => `Changed by pb: ${doubtText(summary)}`;
// A gap a session found in pb itself (pb question add --pb-gap, pb-gaps.mjs): no question and no hold, listed so the human
// can pass it on.
const pbGapLine = ({ task, text }) => `Gap in pb${task ? ` (${taskTitle(task)})` : ""}: ${doubtText(text)}`;
const handledLines = ({ handled, changes, settled, accepted, notes, pbGaps } = {}, fullAt) => [
  ...(Array.isArray(handled) && handled.length > 0 ? folded(handled.map(handledLine), MAX_DOUBTS, fullAt) : []),
  ...(Array.isArray(changes) && changes.length > 0 ? folded(changes.map(changeLine), MAX_DOUBTS, fullAt) : []),
  ...(Array.isArray(accepted) && accepted.length > 0 ? folded(accepted.map(acceptedLine), MAX_DOUBTS, fullAt) : []),
  ...(Array.isArray(notes) && notes.length > 0 ? folded(notes.map(noteLine), MAX_DOUBTS, fullAt) : []),
  ...(Array.isArray(pbGaps) && pbGaps.length > 0 ? folded(pbGaps.map(pbGapLine), MAX_DOUBTS, fullAt) : []),
  ...(Number.isInteger(settled) && settled > 0 ? [settledLine(settled)] : []),
];

function questionLines(gate, { reason = "", taskType = null, refresh = false, facts = {} }, fullAt) {
  const { ask, lines } = GATE_ASKS[gate] ?? OTHER_ASK;
  const context = { taskType, refresh, facts, fullAt };
  const handled = handledLines(facts, fullAt);
  const doubts = questionDoubts(reason, facts);
  if (doubts !== null) return [...(lines?.(context) ?? []), ...handled, ...doubtLines(doubts, fullAt), despite(ask(context), doubts)];
  const why = unsureClassifier(gate, reason, facts) ?? plainWhy(reason);
  if (lines === undefined) return [...handled, `${ask(context)} ${why}`.trim()];
  return [...lines(context), ...handled, ...(why === "" ? [] : [why]), ask(context)];
}

// The question gate eval issues: pure, and stored in needsHuman, so the hooks match the answer against what was asked.
// facts: what pb gate eval read for this gate (see gate-facts.mjs); a fact it could not read is absent, and its line is left out.
// fullAt: the file that holds the full question, which every fold names (pb gate eval passes its absolute path).
export function gateQuestion(gate, { fullAt = QUESTION_FILE, ...asked } = {}) {
  const { header } = GATE_ASKS[gate] ?? OTHER_ASK;
  const lines = questionLines(gate, asked, fullAt);
  return boundedQuestion({ lines: lines.slice(0, -1), ask: lines.at(-1), page: fullAt, header, options: optionsOf(gate, asked) });
}

const isListRow = (line) => /^\s*- /.test(line);
// A list's row stays under the row or the lead line ("Goal check:") before it.
const joinsAbove = (line, above) => isListRow(line) && (isListRow(above) || above.endsWith(":"));

// The full question as Markdown, for pb gate eval to write at QUESTION_FILE: the same lines with no list folded, every
// doubt and the whole goal and body in full. A list stays under its lead line; every other line is its own paragraph.
export function fullQuestion(gate, asked = {}) {
  const { header } = GATE_ASKS[gate] ?? OTHER_ASK;
  const lines = questionLines(gate, asked, null);
  const body = lines.map((line, i) => (i === 0 ? line : `${joinsAbove(line, lines[i - 1]) ? "\n" : "\n\n"}${line}`)).join("");
  return `# ${header}\n\n${body}\n`;
}

// The question the pending gate asked, or null when no gate waits or the ledger holds none.
export const pendingQuestion = (ledger) => ledger?.needsHuman?.question ?? null;

export const fileHash = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

// ---------- gates of a run ----------

export function gatesFor(contract, taskType) {
  const { nodes, gates } = contract.taskTypes[graphFor(contract, taskType).taskType];
  return nodes.filter(({ gate }) => gate !== null).map(({ name, gate }) => ({ name: gate, stage: name, class: gates[gate].class }));
}

const doneStages = (ledger) => new Set(ledger.stages.filter((s) => s.status === "done").map((s) => s.name));

// The first gate behind a finished stage that stands in the way of the next stage.
export function blockingGate(gates, ledger) {
  const done = doneStages(ledger);
  return gates.find(({ name, stage }) => done.has(stage) && !isPassed(ledger, name));
}

export function dueGate(gates, ledger) {
  const done = doneStages(ledger);
  return gates.find(({ name, stage }) => done.has(stage) && !Object.hasOwn(ledger.gates, name));
}

// The gate a human answered with something other than approve, with that answer. It stands until they approve it.
export function answeredGate(gates, ledger) {
  if (ledger.needsHuman !== null) return undefined;
  const gate = blockingGate(gates, ledger);
  if (gate === undefined || !Object.hasOwn(ledger.gates, gate.name)) return undefined;
  const { source, answer } = ledger.gates[gate.name];
  return HUMAN_SOURCES.includes(source) ? { ...gate, answer } : undefined;
}

// The gate of a stage sent back by redo and not restarted yet. A redo leaves no gate record, so the stage holds this.
export const reopenedGate = (gates, { stage }) => (stage.status === REDO_STATUS ? gates.find((gate) => gate.stage === stage.name) : undefined);

// ---------- always-stop conditions ----------

function parsedOrNull(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

const isReport = (report) => report !== null && typeof report === "object" && REPORT_LISTS.every((key) => report[key] === undefined || Array.isArray(report[key]));

// A report carries its stage and attempt, and one with no stamp keeps counting, since nothing shows it is stale.
const isVoidedReport = (report, ledger) => typeof report.stage === "string" && isVoidedAttempt(ledger, report.stage, report.attempt);

const taskReportPath = (root) => join(root, ".pairingbuddy", "run", "task", "report.json");

const UNREADABLE = Symbol("unreadable report");

// The one rule for which report counts: the report when it is readable and not voided, null when it is missing or
// voided, UNREADABLE when it cannot be read.
function standingReport(path, ledger) {
  if (!existsSync(path)) return null;
  const report = parsedOrNull(path);
  if (!isReport(report)) return UNREADABLE;
  return isVoidedReport(report, ledger) ? null : report;
}

// The reviews a report names uncovered that had something to read. A review of a step its stage left out on purpose
// (skipped-steps.mjs: intake on a stated type) had none, so it is not asked about. A report a pb from before that rule
// wrote, on a resumed run, still names it.
function openUncovered(report, ledger, contract) {
  const uncovered = Array.isArray(report.uncovered) ? report.uncovered : [];
  if (typeof report.stage !== "string") return uncovered;
  const stated = statedOf(ledger, contract?.migratedTypes ?? []);
  return reviewSkipOf(skippedSteps(report.stage, { stated })) === null ? uncovered : [];
}

// A report that cannot be read stops too: it may be hiding a decide finding. What the review left that is pb's own limit
// (coverage gaps, a part it did not read, a finding past the refuter cap) is no stop: G:publish lists it (reviewDoubts).
function reportStop(path, ledger) {
  const report = standingReport(path, ledger);
  if (report === null) return null;
  if (report === UNREADABLE) return `${path} cannot be read`;
  return (report.survivors ?? []).some((finding) => finding?.class === "decide") ? "a decide finding survived" : null;
}

function isVoidedReturn(file, ledger) {
  const key = returnFileKey(file);
  return key !== null && isVoidedAttempt(ledger, key.stage, key.attempt);
}

export const isHumanApproved = (ledger, gate) => {
  const record = Object.hasOwn(ledger.gates, gate) ? ledger.gates[gate] : undefined;
  return HUMAN_SOURCES.includes(record?.source) && record.answer === "approve";
};

// A human who approved a gate has seen what its stage and every stage before it left open. A redo removes the gate's
// record, so a record always speaks for the attempt that stands, and a stage after it has not been seen by anyone.
function settledStages(contract, ledger) {
  const { nodes } = contract.taskTypes[graphFor(contract, ledger.taskType).taskType];
  const last = nodes.findLastIndex(({ gate }) => gate !== null && isHumanApproved(ledger, gate));
  return new Set(nodes.slice(0, last + 1).map(({ name }) => name));
}

// A gate the auto policy passed with its doubts deferred has put them on the unit's questions: for the doubts, it settles
// its stage and every stage before it the way a human approval does, so no later gate defers or asks them again.
// Coverage gaps and the rest are not doubts, and stay with settledStages.
function doubtSettledStages(contract, ledger) {
  const { nodes } = contract.taskTypes[graphFor(contract, ledger.taskType).taskType];
  const deferred = (gate) => Array.isArray(ledger.gates[gate]?.deferred);
  // A G:type passed on the type the task states settles the classifier's doubt: the plan already answered it.
  const stated = (gate) => typeof ledger.gates[gate]?.stated === "string";
  // A G:type passed with no human to ask logged the doubt on its record: asking it later would wait forever too.
  const noHuman = (gate) => ledger.gates[gate]?.noHuman === true;
  const last = nodes.findLastIndex(({ gate }) => gate !== null && (isHumanApproved(ledger, gate) || deferred(gate) || stated(gate) || noHuman(gate)));
  return new Set(nodes.slice(0, last + 1).map(({ name }) => name));
}

const COVERED_ROLE = "implement-tests";

// A pass at RED after an earlier GREEN is the CLI's call: once it recorded the test covered, a question about it is answered.
function isCoveredPass(key, { tests: { perTest = {} } }) {
  if (key?.role !== COVERED_ROLE || key.item === null || !Object.hasOwn(perTest, key.item)) return false;
  return perTest[key.item].covered?.done === true;
}

function isSettled(file, settled, ledger) {
  const key = returnFileKey(file);
  return settled.has(key?.stage) || isCoveredPass(key, ledger);
}

// A lens finding's id, or null when the lens item cannot form one.
function findingIdOf(lens, index) {
  try {
    return buildFindingId({ lens, index });
  } catch {
    return null;
  }
}

// A fix was kept when nothing rolled it back and its course check said better, or named the one finding of several the
// fix missed (a partial fix, fix-loop.mjs: its commit stands). Returns the check, or null.
function keptCheckOf({ pbKey, stage, item, round, attempt }, dir, ledger) {
  if ((ledger.fixes?.rollbacks ?? []).some((rollback) => rollback?.key === pbKey)) return null;
  const check = readReturn(dir, buildKey({ stage, role: "course-checker", item, round, attempt }));
  if (typeof check?.finding_id !== "string") return null;
  return check.verdict === "better" || check.mistake === "missed-finding" ? check : null;
}

// The kept fixes at this stage attempt, each as { round, key, missed, files }: a review has one fix, for every finding that
// stands; missed is the finding a partial fix's check named, else null; files, what its fixer declared it changed.
function keptFixes(dir, stage, ledger) {
  const fixes = returnsAt(dir, stage).filter(({ role }) => role === "fix");
  return fixes.flatMap((fix) => {
    const check = keptCheckOf(fix, dir, ledger);
    return check === null ? [] : [{ round: fix.round, key: fix.pbKey, missed: check.verdict === "better" ? null : check.finding_id, files: readReturn(dir, fix.pbKey)?.files_changed ?? [] }];
  });
}

// The lenses a kept fix answered at this stage attempt: every lens of the round's survivors once its one fix was kept, or
// all but the missed finding's for a partial fix, the rule the fix loop returns (fix-loop.mjs keptLenses).
export function keptFixLenses(dir, stage, ledger, round) {
  const kept = keptFixes(dir, stage, ledger);
  const lenses = round.survivors.map((finding) => lensOfPart(lensOfFinding(finding)));
  if (kept.length === 0) return new Set();
  if (kept.some(({ missed }) => missed === null)) return new Set(lenses);
  const missed = new Set(round.survivors.filter(({ id }) => kept.some((fix) => fix.missed === id)).map((finding) => lensOfPart(lensOfFinding(finding))));
  return new Set(lenses.filter((lens) => !missed.has(lens)));
}

// The commit a finding left as is was last judged at: the commit a partial fix's check judged when it named this finding
// missed, else the HEAD the stage's review read (subjects[].head). Null when the record names none.
function judgedAt(dir, stage, ledger, finding) {
  const partial = keptFixes(dir, stage, ledger).find(({ missed }) => missed === finding.id);
  const fixSha = partial === undefined ? null : (ledger.checkpoints ?? []).find(({ step, key }) => step === "fix" && key === partial.key)?.sha;
  if (typeof fixSha === "string" && fixSha !== "") return fixSha;
  const subject = (Array.isArray(ledger.subjects) ? ledger.subjects : []).find((one) => one?.stage === stage.name && one.attempt === stage.attempt);
  return typeof subject?.head === "string" ? subject.head : null;
}

// Whether the full suite is green on HEAD's content (full-suite.mjs, the one reader): what lets a later commit count as a fix.
export function suiteGreenAtHead(root, ledger) {
  const head = headOf(root);
  return head !== null && fullRunStanding(ledger?.tests?.full, head, treeOfCommit(root, head)) === "green";
}

// The judge of a run against HEAD (stale-findings.mjs): (where, since) => fixed by a later commit. A judge that never
// says so with no root to read.
export const runLaterFixJudge = (root, ledger) => (root === null || root === undefined ? () => false : laterFixJudge(root, suiteGreenAtHead(root, ledger)));

// The places of findings, as a question keeps them so the end can judge it again ({ where, since }): none unless every
// finding names a file and the commit it was judged at, since a question is closed only when all of them were fixed.
export function placesOf(findings) {
  const places = findings.map(({ where, since }) => ({ where, since }));
  return places.length > 0 && places.every(({ where, since }) => placeOf(where) !== null && typeof since === "string") ? { places } : {};
}

// The real problems a stage attempt's review found that no kept fix answered: the blocking survivors left as is (a fix
// rolled back at the cap, one the course checker did not keep, or a group never tried). They are never dropped: outside
// auto G:task-end asks, under auto with a unit open they wait on the unit's questions for G:publish (deferredAtGate), and
// a task that ended without either carries them into the unit's questions. Live, 2026-12-08: Task 115d2 was ticked done
// under auto with five such problems after its only fix was rolled back at the cap.
export function unfixedRealFindings(dir, stage, ledger) {
  return survivorsWithOutcome(dir, stage, ledger, "left as is");
}

// A stage attempt's blocking survivors whose outcome is the one given ("left as is" or "fixed"), each with since: the
// commit it was last judged at (judgedAt), which the judge against HEAD reads.
function survivorsWithOutcome(dir, stage, ledger, wanted) {
  if (!returnsAt(dir, stage).some(({ role }) => role === "lens")) return [];
  let round;
  try {
    round = lensRoundAt(dir, stage, ledger.taskType, undefined, ledger);
  } catch {
    return [];
  }
  const ids = new Set(findingOutcomes(round, keptFixLenses(dir, stage, ledger, round)).filter(({ outcome }) => outcome === wanted).map(({ id }) => id));
  return blockingSurvivors(round).filter(({ id }) => ids.has(id)).map((finding) => ({ ...finding, since: judgedAt(dir, stage, ledger, finding) }));
}

// Every finding a kept fix of the run's reviews answered (outcome "fixed"), blocking or not, whoever settled the review's
// gate: an edge gap that makes one's claim is no work for the build (edge-behaviour.mjs edgeGapStates). A review that
// cannot be read names none.
export function fixedReviewFindings(dir, ledger) {
  if (!existsSync(dir)) return [];
  return reviewedStages(ledger, undefined).flatMap((stage) => {
    if (!returnsAt(dir, stage).some(({ role }) => role === "lens")) return [];
    try {
      const round = lensRoundAt(dir, stage, ledger.taskType, undefined, ledger);
      return findingOutcomes(round, keptFixLenses(dir, stage, ledger, round)).filter(({ outcome }) => outcome === "fixed");
    } catch {
      return [];
    }
  });
}

// A finding told on one line: its title, or its claim's first sentence, with where it is.
export function findingGist({ title, claim, where }) {
  const gist = typeof title === "string" && title.trim() !== "" ? title.trim() : firstSentence(String(claim ?? ""));
  return typeof where === "string" && where.trim() !== "" ? `${gist} (${where.trim()})` : gist;
}

// Whether a stage's review has a fix loop (its lens row fixes through the course checker), so a real finding it leaves is a
// fix that did not stick. A review with no fixer (the scope lens, the build's tidy-ups) hands its findings on otherwise.
function reviewFixes(stageName, taskType) {
  const rows = LENS_MAP.rows.filter((row) => row.stage === stageName || `code-${row.stage}` === stageName);
  const row = rows.find((candidate) => candidate.taskTypes?.includes(taskType)) ?? rows.find((candidate) => candidate.taskTypes === undefined);
  return row?.fix === "course-checker";
}

// G:type weighs intake's own review (lensReason); a stated type settles it. G:publish weighs the PR draft's.
const OWN_GATE_REVIEWS = ["intake", "pr-draft"];

// The stage attempts that stand whose review has a fix loop and no human settled at its gate.
function reviewedStages(ledger, contract) {
  const settled = contract === undefined ? new Set() : settledStages(contract, ledger);
  const standing = (Array.isArray(ledger.stages) ? ledger.stages : []).map(({ name, attempt }) => ({ name, attempt: Number.isInteger(attempt) ? attempt : 1 }));
  const current = ledger.stage === null || ledger.stage === undefined ? [] : [ledger.stage];
  const stages = [...standing.filter(({ name }) => name !== ledger.stage?.name), ...current];
  return stages.filter(({ name }) => !OWN_GATE_REVIEWS.includes(name) && !settled.has(name) && reviewFixes(name, ledger.taskType));
}

// ---------- triage: which unfixed findings the human decides ----------

// A finding the human must decide: one that can lose work, a behaviour risk, or a high-severity one. Anything else a review
// leaves unfixed is a local quality point (a name, a comment, a brittle test): it is accepted with a note and shown at
// G:publish, never asked about. Live, 2026-12-13: three test-style findings held a whole night at G:task-end.
export const isDecisionFinding = (finding) => finding?.losesWork === true || finding?.loses_work === true || finding?.kind === "risk" || finding?.severity === "high";
export const losesWorkFinding = (finding) => finding?.losesWork === true || finding?.loses_work === true;

const ACCEPTED_STYLE = "a local quality point with no behaviour risk, accepted as it is";
const ACCEPTED_REPEAT = "repeats a finding a kept fix answered";
const ACCEPTED_LATER = "fixed by a later commit: the code it points at changed after the review, and the full suite is green on HEAD";
const titleWords = (finding) => new Set(String(finding?.title ?? finding?.claim ?? "").toLowerCase().match(/[a-z0-9_]+/g) ?? []);
const whereFile = (finding) => String(finding?.where ?? "").trim().split(/[:\s]/)[0];

// Whether a kept fix already answered the finding: the same file and most of the title's words, at any lines (the fix may
// have moved them). Not lens-merge.mjs's sameFindingGroups, which asks another question: whether two lenses said one
// finding at one place.
function answeredByFix(a, b) {
  if (whereFile(a) !== whereFile(b)) return false;
  const one = titleWords(a);
  const two = titleWords(b);
  const shared = [...one].filter((word) => two.has(word)).length;
  const all = one.size + two.size - shared;
  return all > 0 && shared / all >= 0.5;
}

// The run's unfixed findings split: queued (the human decides them) and accepted (each with its note). Each is judged
// against HEAD first (laterFixed: (where, since) => fixed by a later commit, stale-findings.mjs): the review judged it
// before the safety net's own fix and the commits after it landed, so one they fixed is accepted, never queued.
// The blocking survivors of the task's reviews that a kept fix answered, by the lens rule (keptFixLenses), each with declared:
// the files the fixes that did not miss it say they changed. A claim the stage's finish and the task's end check against the diff (preconditions.mjs unbackedDone).
export const fixedSurvivors = (root, ledger, contract) => reviewedStages(ledger, contract).flatMap((stage) => survivorsWithOutcome(artifactsDir(root), stage, ledger, "fixed").map((finding) => ({ ...finding, declared: keptFixes(artifactsDir(root), stage, ledger).flatMap(({ missed, files }) => (missed === finding.id ? [] : files)) })));

export function triageUnfixed(dir, ledger, contract, laterFixed = () => false) {
  const stages = reviewedStages(ledger, contract);
  const fixed = stages.flatMap((stage) => survivorsWithOutcome(dir, stage, ledger, "fixed"));
  const queued = [];
  const accepted = [];
  for (const finding of stages.flatMap((stage) => unfixedRealFindings(dir, stage, ledger))) {
    if (laterFixed(finding.where, finding.since)) accepted.push({ finding, note: ACCEPTED_LATER });
    else if (fixed.some((fix) => answeredByFix(fix, finding))) accepted.push({ finding, note: ACCEPTED_REPEAT });
    else if (isDecisionFinding(finding)) queued.push(finding);
    else accepted.push({ finding, note: ACCEPTED_STYLE });
  }
  return { queued, accepted };
}

// An auto pass of G:task-end that queued the review's unfixed problems on the unit's questions (a question from the final
// review is on its deferred list), or set them down as open notes (noted, at the rework cap): they are queued already, so
// nothing carries them again. An older pb's pass that deferred only doubts left them, and they are still carried.
export const reviewQueuedAtTaskEnd = (ledger) => {
  const { deferred, noted } = ledger.gates?.["G:task-end"] ?? {};
  return (Array.isArray(deferred) && deferred.some(({ step }) => step === "the final review")) || (Number.isInteger(noted) && noted > 0);
};

// The unit question a ticked task's unfixed review problems become (pb status carries them; the question recovery rebuilds it).
// It keeps the findings' places (placesOf), so the end judges it again against HEAD before it is settled or asked.
export const carriedReviewDoubt = (ledger, left) => ({
  step: "the final review",
  ambiguity: `${taskTitle(ledger.task) || "A task"} was ticked done while its review had found ${left.length === 1 ? "a real problem" : `${left.length} real problems`} that no fix answered: ${left.map(findingGist).join("; ")}. Should they be reworked?`,
  ...REWORK_THEM,
  ...placesOf(left),
});

const UNFIXED_PREFIX = "the review left";
const unfixedText = (left, where = "") => `${UNFIXED_PREFIX} ${counted(left.length, "real problem")} unfixed${where}: ${left.map(findingGist).join("; ")}`;

// The lenses of the task's reviews that said they could not see what they were asked to review (lens-merge.mjs
// unreviewed), by stage: they checked nothing, so their empty findings are no pass. Live: every lens of a merge review
// said it could not run git, none compared the file with the merge's parents, and G:task-end passed under auto.
export function unreviewedLenses(root, ledger, contract) {
  const dir = artifactsDir(root);
  return reviewedStages(ledger, contract).flatMap((stage) => {
    if (!returnsAt(dir, stage).some(({ role }) => role === "lens")) return [];
    try {
      return lensRoundAt(dir, stage, ledger.taskType, undefined, ledger).unreviewed ?? [];
    } catch {
      return [];
    }
  });
}
const lensNames = (lenses) => [...new Set(lenses)].map((lens) => plainName(lens) ?? lens).join(", ");
export const unreviewedText = (lenses) => `${new Set(lenses).size === 1 ? "a review" : "reviews"} could not see what ${new Set(lenses).size === 1 ? "it was" : "they were"} asked to review, so the task was not reviewed there: ${lensNames(lenses)}`;

// A task whose review could not see its subject was not reviewed: G:task-end never passes it as reviewed.
function unreviewedReason(root, ledger, contract) {
  const lenses = unreviewedLenses(root, ledger, contract);
  return lenses.length === 0 ? null : unreviewedText(lenses);
}

function unfixedReason(root, ledger, contract) {
  const { queued } = triageUnfixed(artifactsDir(root), ledger, contract, runLaterFixJudge(root, ledger));
  return queued.length === 0 ? null : unfixedText(queued);
}

// The real problems the PR draft's review (claims, permanence) left in the text that goes out, after the stage's one
// redraft (its fix loop) tried them. None outside a pr-draft run.
export function draftTextProblems(root, ledger) {
  if (ledger?.stage?.name !== "pr-draft") return [];
  return unfixedRealFindings(artifactsDir(root), ledger.stage, ledger);
}

// The line of the body's list for review (draft-defects.mjs withDefectsForReview) a problem left in the text is.
export const draftTextLine = (finding) => `In this description: ${String(finding?.title ?? finding?.claim ?? "").trim()}`;

// The problems the review left in the text hold G:publish: outside auto the human judges them. Under auto the draft goes
// out with each one listed in its body for the one approval at the end (pb gap 18: T12c1 went round G:publish, park and
// switch on four of them), so a problem the body lists holds nothing there.
function draftUnfixedReason(root, ledger) {
  const found = draftTextProblems(root, ledger);
  const body = autoRun(ledger) && found.length > 0 && existsSync(prBodyPath(root)) ? readFileSync(prBodyPath(root), "utf8") : null;
  const left = body === null ? found : found.filter((finding) => !body.split("\n").includes(`- ${draftTextLine(finding)}`));
  return left.length === 0 ? null : unfixedText(left, " in the pull request text");
}

// The code defects the pull request drafter reported in this attempt's first draft (draft-defects.mjs), each settled by
// the refuter the pr-draft stage sent it: { survivors, refuted, unrefuted }, by the lens round's own rule. Read from the
// returns the tap filed, never from what the session relays. A redraft fixes text, so the first draft's defects stand.
export function draftDefectRound(root, ledger) {
  const none = { survivors: [], refuted: [], unrefuted: [] };
  if (ledger.stage?.name !== "pr-draft") return none;
  const dir = artifactsDir(root);
  const { attempt } = ledger.stage;
  const fileOf = (role, item) => join(dir, `${buildKey({ stage: "pr-draft", role, item, round: 1, attempt })}.json`);
  const draft = existsSync(fileOf("draft-pull-request", null)) ? parsedOrNull(fileOf("draft-pull-request", null)) : null;
  const sent = defectFindings(draft?.defects);
  if (sent.length === 0) return none;
  const verdicts = sent.map(({ id }) => (existsSync(fileOf("refuter", id)) ? acceptVerdict(id, parsedOrNull(fileOf("refuter", id))) : null)).filter((verdict) => verdict !== null);
  const { survivors, refuted, unrefuted } = settleLensRound({ refuting: true, uncovered: [], sent }, verdicts);
  return { survivors, refuted, unrefuted };
}

// The drafter's defects that still hold G:publish: each one no refuter knocked down (one with no verdict stands too: a
// defect is never dropped unseen), minus those an earlier publish already left for the human's review as notes
// (rework-limits.mjs publishDefectDecision). A survivor its refuter answered is confirmed (confirmed: true): past the limits
// the confirmed ones get one round more, a known one among them. None in a refresh, which has no unit to rework.
export function openDraftDefects(root, ledger) {
  if (isRefreshRun(ledger)) return [];
  const { survivors, unrefuted } = draftDefectRound(root, ledger);
  const standing = [...survivors.map((finding) => ({ ...finding, confirmed: true })), ...unrefuted];
  const prints = standing.map(findingPrint);
  const { known } = publishDefectDecision(unitReworkEntries(root), prints, { confirmed: confirmedPrints(standing, prints) });
  return standing.filter((_, i) => !known.includes(prints[i]));
}

// The unit's rework ledger entries (the project's store); none with no unit record to key them by.
const unitReworkEntries = (root) => chainOf(readReworkLedger(root), ledgerKeyOf(parsedOrNull(join(root, ".pairingbuddy", "run", "unit.json")))).entries;

// Every drafter's defect the unit's records hold, the same at each weighing (progress rule 2): this draft's that hold
// G:publish and each one a publish left for review (defectsLeft, kept in the store), so a park, a switch or a new run
// loses none. What G:publish shows, the body lists and the human's rework first reworks.
export const unitDraftDefects = (root, ledger) => (isRefreshRun(ledger) ? [] : [...openDraftDefects(root, ledger), ...defectsLeft(unitReworkEntries(root)).map(({ gist }) => ({ title: gist, claim: gist }))]);

// The prints of the defects a refuter confirmed, from findings marked confirmed and their prints in the same order.
export const confirmedPrints = (findings, prints) => prints.filter((_, i) => findings[i]?.confirmed === true);

export const DEFECTS_PREFIX = "the pull request drafter found";
const draftDefectsReason = (root, ledger) => {
  const open = openDraftDefects(root, ledger);
  return open.length === 0 ? null : `${DEFECTS_PREFIX} ${counted(open.length, "likely defect")} in the code: ${open.map(findingGist).join("; ")}`;
};

// The outcome of each finding of a stage attempt's lens round, by id; null when the record cannot settle the round.
function outcomesAt(dir, stage, ledger) {
  try {
    const round = lensRoundAt(dir, stage, ledger.taskType, undefined, ledger);
    return new Map(findingOutcomes(round, keptFixLenses(dir, stage, ledger, round)).map(({ id, outcome }) => [id, outcome]));
  } catch {
    return null;
  }
}

// A lens's doubt stands while one of its findings stands: one its refuter did not knock down and no kept fix answered.
// A lens with no findings, or a round the record cannot settle, keeps its doubt.
function lensDoubtStands(key, { findings }, dir, ledger) {
  if (!Array.isArray(findings) || findings.length === 0) return true;
  const outcomes = outcomesAt(dir, { name: key.stage, attempt: key.attempt }, ledger);
  if (outcomes === null) return true;
  return findings.some((_, i) => [undefined, "left as is"].includes(outcomes.get(findingIdOf(key.item, i + 1))));
}

// A refuter's doubt is about its one finding, so it stands unless the refuter knocked the finding down or a fix kept in a
// later round of the same review fixed it: the report's "settled by a later fix" rule.
function refuterDoubtStands(key, artifact, dir, ledger) {
  if (acceptVerdict(key.item, artifact)?.verdict === "refuted") return false;
  const stage = { name: key.stage, attempt: key.attempt };
  if (!keptFixes(dir, stage, ledger).some((fix) => fix.round > key.round)) return true;
  return outcomesAt(dir, stage, ledger)?.get(key.item) !== "fixed";
}

// Whether a return's doubt still stands after its round: a refuter's while its finding stands, a lens's while one of its
// findings stands, a fix's unless it was kept. Every other return's doubt (the stage's own subject) stands.
function doubtStands(file, artifact, dir, ledger) {
  const key = returnFileKey(file);
  if (key?.role === "refuter") return refuterDoubtStands(key, artifact, dir, ledger);
  if (key?.role === "lens") return lensDoubtStands(key, artifact, dir, ledger);
  if (key?.role === "fix") return keptCheckOf({ ...key, pbKey: file.replace(/\.json$/, "") }, dir, ledger) === null;
  // A version a kept fix replaced is not the artifact any more: the gate judges the current one (live, an intake whose fix
  // made spike bug_fix with no doubt left, and G:type still asked the first return's question).
  if (key?.role === ARTIFACT_PRODUCERS[key?.stage] && currentVersionKey(readdirSync(dir), { name: key.stage, attempt: key.attempt }, ledger) !== file.replace(/\.json$/, "")) return false;
  // A refused RED or GREEN try's doubt is moot once a later step finished its test (shared-node/build-pass.mjs).
  if (key !== null && cycleDoubtSettled(file.replace(/\.json$/, ""), ledger)) return false;
  return true;
}

// The returns whose ambiguity is still open, each with its ambiguity, in file order. `unreadable` names the first return
// that cannot be read, which may hide one more.
function openReturns(dir, ledger, settled) {
  const open = [];
  if (!existsSync(dir)) return { open };
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".json") && !name.startsWith(".") && !isVoidedReturn(name, ledger)).sort()) {
    const artifact = parsedOrNull(join(dir, file));
    if (artifact === null) return { open, unreadable: file };
    const { ambiguity = null } = artifact;
    // ambiguity_options: the answers the step suggests for its doubt, which the human may pick instead of typing one.
    const options = Array.isArray(artifact.ambiguity_options) ? { options: artifact.ambiguity_options } : {};
    if (ambiguity !== null && ambiguity !== "" && !isSettled(file, settled, ledger) && doubtStands(file, artifact, dir, ledger)) open.push({ file, ambiguity, ...options });
  }
  return { open };
}

// It names every open return, because approving this gate settles them all.
function ambiguityStop(dir, ledger, settled) {
  const { open, unreadable } = openReturns(dir, ledger, settled);
  if (unreadable !== undefined) return `the return ${unreadable} cannot be read`;
  if (open.length === 0) return null;
  const files = open.map(({ file }) => file);
  return files.length === 1 ? `the return ${files[0]} carries an open ambiguity` : `these returns carry an open ambiguity: ${files.join(", ")}`;
}

// The open ambiguities the gate's stop would name, by the same rule, as { file, ambiguity, options? }; null when a return cannot be read.
export function openDoubts(contract, ledger, root) {
  const { open, unreadable } = openReturns(artifactsDir(root), ledger, doubtSettledStages(contract, ledger));
  return unreadable === undefined ? open : null;
}

const COVERAGE_ROLE = "verify-test-coverage";

// The newest coverage return that stands, since the loop closes gaps round by round and only its last word counts.
function newestCoverage(dir, ledger) {
  const standing = readdirSync(dir)
    .filter((name) => name.endsWith(".json") && !name.startsWith(".") && !isVoidedReturn(name, ledger))
    .map((file) => ({ file, key: returnFileKey(file) }))
    .filter(({ key }) => key?.role === COVERAGE_ROLE && key.item === null)
    .sort((a, b) => b.key.attempt - a.key.attempt || b.key.round - a.key.round);
  return standing[0]?.file ?? null;
}

// The scenarios no test covers: what the build's coverage loop left once its rounds stalled (they outlive the stage's
// report, which the next stage's report replaces), and what the review found. Task end joins them to the one list of
// behaviour with no test (edge-behaviour.mjs withUntestedGaps). A return that cannot be read names none.
export function untestedScenarios(root, ledger, contract) {
  const dir = artifactsDir(root);
  const file = existsSync(dir) ? newestCoverage(dir, ledger) : null;
  const coverage = file === null || isSettled(file, settledStages(contract, ledger), ledger) ? [] : parsedOrNull(join(dir, file))?.gaps;
  const report = standingReport(taskReportPath(root), ledger);
  const reviewed = report === null || report === UNREADABLE ? [] : report.gaps;
  return [...(Array.isArray(coverage) ? coverage : []), ...(Array.isArray(reviewed) ? reviewed : [])];
}

// The config files whose hash is not the one recorded, nor reached from it by a change pb knows of (config-known.mjs, the
// one record): test-config.json and git-config.json, in that order. A missing test-config.json counts as changed.
// git-config.json is tracked only when the unit recorded a hash; then a missing file counts as changed too.
// The human's own edit of either file that loads is theirs, recorded at this read (test-run.mjs readTestConfig does the same
// for every test run): only a file pb cannot load counts as changed.
export function changedConfigs({ configHash, gitConfigHash }, root) {
  const differs = (path, file, pinned) => !existsSync(path) || !isKnownConfig(root, file, pinned, fileHash(path));
  const loads = (read) => {
    try {
      read();
      return true;
    } catch {
      return false;
    }
  };
  const ownGitEdit = () => {
    readGitConfig(root);
    recordConfigChange(root, { file: "git-config.json", oldHash: gitConfigHash, newHash: fileHash(gitConfigPath(root)), how: "the human's own edit" });
  };
  return [
    ...(!loads(() => readTestConfig(root, configHash)) && differs(configFileOf(root, "test-config.json"), "test-config.json", configHash) ? ["test-config.json"] : []),
    ...(gitConfigHash !== undefined && differs(gitConfigPath(root), "git-config.json", gitConfigHash) && !loads(ownGitEdit) ? ["git-config.json"] : []),
  ];
}

const CONFIG_STOPS = { "test-config.json": "the config hash changed during the run", "git-config.json": "the git-config hash changed during the run" };

const configStop = (hashes, root) => CONFIG_STOPS[changedConfigs(hashes, root)[0]] ?? null;

// skipDoubts: the reason as it would stand with every open doubt answered, which is when an auto pass may defer them.
function stopReason(contract, ledger, root, { skipDoubts = false } = {}) {
  if (ledger.stop !== null) return `the run stopped: ${ledger.stop.reason}`;
  const artifacts = artifactsDir(root);
  const settled = settledStages(contract, ledger);
  const doubts = skipDoubts ? null : ambiguityStop(artifacts, ledger, doubtSettledStages(contract, ledger));
  return configStop(ledger, root) ?? doubts ?? reportStop(taskReportPath(root), ledger);
}

// ---------- the decision ----------

const CLASS_REASONS = {
  decide: "it is a decide gate, which always asks",
  conditional: "no classifier reports certain",
};

export function policyReason(ledger) {
  const { mode } = ledger.policy;
  if (autoRun(ledger)) return null;
  return mode === "" ? "no gate policy is recorded" : `the gate policy is ${mode}, not auto`;
}

const SCOPE_GATE = "G:scope";

// A lens survivor counts as open unless it is explicitly non-blocking (blocking: false).
const blockingSurvivors = (report) => (report.survivors ?? []).filter((finding) => finding?.blocking !== false);

const SCOPE_REASON = "the scope lens found the scope may not serve the stated intent";

// The scope lens may flag that the scope does not serve the stated intent; a blocking survivor asks, unless auto with a
// unit open sets it aside as a question for the human (deferredAtGate): the tidy-up changes no behaviour, and the human's
// answer can still rework it.
// A finding that names a file the scoped change will break is no doubt: it joined the scope (stage-run.mjs scopeBreaks).
const scopeOpen = (report) => blockingSurvivors(report).filter((finding) => !isBreak(finding));

function scopeReason(root, ledger) {
  const report = standingReport(taskReportPath(root), ledger);
  if (report === null) return null;
  const blocked = scopeOpen(report).length > 0;
  return blocked ? SCOPE_REASON : null;
}

// The scope lens's blocking findings as doubts for the unit's questions, one per finding. A known break joined the scope.
export function scopeDoubts(root, ledger) {
  const report = standingReport(taskReportPath(root), ledger);
  if (report === null) return [];
  return scopeOpen(report).map((finding) => ({
    step: "checking the tidy-up list",
    ambiguity: `A reviewer doubts the tidy-up fits the goal: ${doubtText(String(finding?.message ?? finding?.claim ?? "no reason given"))}. Is the tidy-up list right?`,
  }));
}

const TYPE_GATE = "G:type";

const artifactsDir = (root) => join(root, ".pairingbuddy", "run", "task", "artifacts");

// G:type asks when a runner has no selector_template (for task types that need test selection) or when the classifier is not certain.
function selectorReason(root, ledger, contract) {
  if (!needsTestSelection(contract, ledger.taskType)) return null;
  const advice = selectorAdvice(readTestConfig(root, ledger.configHash));
  if (advice === null) return null;
  return `${advice}. Once the human has added it, the run asks them to accept the changed file at its next test run, and goes on`;
}

// Outside auto mode a type the classifier is not certain of asks, since the type picks the whole workflow. In auto mode it
// never gets here: the classifier's type stands and the gate record keeps what it stood on (askReason, typePassedOn).
function classifierReason(root, ledger) {
  const content = keptIntakeReturn(artifactsDir(root), ledger.stage.attempt)?.content;
  return content?.confidence === "certain" ? null : "the classifier does not report certain";
}

function lensReason(root, ledger) {
  const report = standingReport(taskReportPath(root), ledger);
  if (report === null) return null;
  // Intake has one lens, so one kept fix group covers all its findings. G:type is due only after intake is done, and that needs
  // `stage finish`, which the script reaches only after fixStop let it through: a fix still standing then was kept by the course
  // check (a stop before the check asks at every gate first). A rolled-back fix was moved to rejected/, so the kept return is a fix.
  const fixed = keptIntakeReturn(artifactsDir(root), ledger.stage.attempt)?.role === "fix";
  return blockingSurvivors(report).length > 0 && !fixed ? "the classification lens has an open finding" : null;
}

// In auto mode no human answers (shared-node/auto-mode.mjs): a question waits forever, so pb takes the classifier's type,
// keeps the doubt on the gate record, and the run goes on.
const autoRun = autoRunOf;

// What a G:type auto pass stood on when it was less than certain, for the gate record and the report: the confidence, and
// noHuman since no human was there to ask; else null.
export function typePassedOn(root, ledger, gate) {
  if (gate !== TYPE_GATE) return null;
  const confidence = keptIntakeReturn(artifactsDir(root), ledger.stage.attempt)?.content?.confidence;
  if (confidence === "certain") return null;
  return autoRun(ledger) ? { confidence: confidence ?? "unknown", noHuman: true } : null;
}

const typeReason = (root, ledger, contract) => selectorReason(root, ledger, contract) ?? classifierReason(root, ledger) ?? lensReason(root, ledger);

const TASK_END_GATE = "G:task-end";

// A refactoring step refused on every try, or one that declined its item with a question, is left as is, and the run goes on (a check inside a step never stops it): the
// task's end is where the human decides whether the task stands without it (docs/design/strict-at-the-edges.md).
// A step left undone that a later commit did (its issue's place changed since the step was left, at leftAsIs.head, with
// the full suite green on HEAD: stale-findings.mjs) is no longer undone.
function undoneRefactorReason(ledger, root = null) {
  const steps = (ledger.checkpoints ?? []).filter(({ step, stage }) => step === "refactor-step" && stage === "code-refactor-apply");
  const newest = Math.max(0, ...steps.map(({ attempt }) => attempt ?? 0));
  const left = steps.filter(({ leftAsIs, attempt }) => leftAsIs !== undefined && (attempt ?? 0) === newest);
  const laterFixed = left.some(({ leftAsIs }) => typeof leftAsIs?.head === "string") ? runLaterFixJudge(root, ledger) : () => false;
  const issues = left.length === 0 || root === null ? new Map() : new Map((refactorSteps(artifactsDir(root), ledger) ?? []).map(({ item, issue }) => [item, issue]));
  const doneLater = ({ key, leftAsIs }) => {
    const issue = issues.get(String(key).split(".")[2]);
    return issue !== undefined && laterFixed(Number.isInteger(issue.line) ? `${issue.file}:${issue.line}` : issue.file, leftAsIs?.head);
  };
  const undone = left.filter((step) => !doneLater(step));
  if (undone.length === 0) return null;
  const items = [...new Set(undone.map(({ key }) => String(key).split(".")[2]))];
  // The rework it becomes is a task of its own, where a step's item means nothing: each says what it was and what blocked it.
  const blockers = new Map(undone.map(({ key, leftAsIs }) => [String(key).split(".")[2], typeof leftAsIs?.blocker === "string" ? leftAsIs.blocker.trim() : ""]));
  const told = (item) => {
    const issue = issues.get(item);
    const what = [issue?.file && `${issue.file}${Number.isInteger(issue.line) ? `:${issue.line}` : ""}`, issue?.description, issue?.suggestion].filter((part) => typeof part === "string" && part.trim() !== "").join(": ");
    const blocker = blockers.get(item);
    return `${item}${what === "" ? "" : ` (${what})`}${blocker === "" ? "" : `, blocked by: ${blocker}`}`;
  };
  return `the refactoring left ${counted(items.length, "refactoring step")} undone: ${items.map(told).join("; ")}`;
}

// Structure a step handed back as gaps (edge-behaviour.mjs structureGaps): the build only adds tests, so it never makes a
// rename, a comment or a duplicate test's removal, and no send-back goes to it for them. The task's end hands each on as
// rework, which runs on the refactor route (questions.mjs reworkParts).
const structureLeft = (ledger) => structureGaps({ tests: ledger.tests });
function structureReason(ledger) {
  const left = structureLeft(ledger);
  return left.length === 0 ? null : `${counted(left.length, "item")} of structure the build cannot make, for the refactor route: ${left.map(({ text }) => text).join("; ")}`;
}

// A failed final check (final-check-results.mjs) is no doubt to set aside: G:task-end asks the human under any policy.
function finalCheckReason(ledger) {
  const failed = failedFinalChecks(ledger).map(({ id }) => id);
  return failed.length === 0 ? null : `a final check failed: ${failed.join(", ")}`;
}

// The reasons only one gate has, by gate name.
const GATE_REASONS = {
  [TASK_END_GATE]: ({ root, ledger, contract }) => finalCheckReason(ledger) ?? unreviewedReason(root, ledger, contract) ?? unfixedReason(root, ledger, contract) ?? undoneRefactorReason(ledger, root) ?? structureReason(ledger),
  [SCOPE_GATE]: ({ root, ledger }) => scopeReason(root, ledger),
  [TYPE_GATE]: ({ root, ledger, contract }) => typeReason(root, ledger, contract),
  [PUBLISH_GATE]: ({ root, ledger, voided }) => publishReason(ledger, root, voided),
};

// A gate with its own reason decides for itself; the class reason is for gates that have none.
export const gateOwnReason = (gate, args) => (GATE_REASONS[gate.name] ? GATE_REASONS[gate.name](args) : (CLASS_REASONS[gate.class] ?? null));

// The type the task states for itself on a Type: line, which the planner wrote and the human approved with the plan, or null.
export const statedTypeOf = (contract, ledger) => statedType(ledger.task, contract.migratedTypes);

// G:type with a stated type, or with no human to ask: that is the type, under any policy, and no doubt on it is asked.
// Only a stop, or a runner the type cannot select tests with, still asks.
const statedTypeReason = (contract, ledger, root) => stopReason(contract, ledger, root, { skipDoubts: true }) ?? selectorReason(root, ledger, contract);

// Why this gate must ask a human, or null when it passes under the recorded policy.
export const askReason = (contract, ledger, gate, root, voided = null, opts = {}) =>
  gate.name === TYPE_GATE && (statedTypeOf(contract, ledger) !== null || autoRun(ledger))
    ? statedTypeReason(contract, ledger, root)
    : stopReason(contract, ledger, root, opts) ?? gateOwnReason(gate, { root, ledger, voided, contract }) ?? policyReason(ledger);

// Whether askReason gave a gate's open doubts as its reason.
export const isDoubtReason = (reason) => typeof reason === "string" && AMBIGUITY_REASON.test(reason);

// Under auto, a gate's decisions wait on the unit's questions until G:publish asks them (questions.mjs, deferredAtGate).
// Never G:publish itself, the gate that asks them, nor G:type: the type picks the whole workflow, so a question on it is
// asked before any work is built on it.
const NEVER_DEFERS = [PUBLISH_GATE, TYPE_GATE];

// ---------- what an auto gate sets aside instead of stopping ----------

// Why an auto gate still asks instead of setting its decisions aside: pb is stuck, as the one failure pattern classifies it
// (auto-route.mjs holdFrom, read here on the run's stop), or the config changed, a decision only the human makes. A record
// pb cannot read is its own bookkeeping, and no reason to ask. Everything else a continue gate weighs waits on the unit's
// questions while the run goes on (strict-at-the-edges.md).
const askingHold = (ledger, root) => holdFrom({ held: ledger.stop === null ? null : { code: ledger.stop.code, text: ledger.stop.reason } }) ?? configStop(ledger, root);

// The gists of the prints whose findings declared fixing them changes only structure (rework-limits.mjs findingPrint), for
// the question's structureFindings: the rework runs them on the refactor route (questions.mjs reworkParts).
const structureFindingsOf = (prints) => {
  const gists = prints.filter((print) => workRoute(print) === "refactor").map(({ gist }) => gist);
  return gists.length > 0 ? { structureFindings: gists } : {};
};

// The findings only the human decides (class decide) that survived the task's review.
function decideFindings(root, ledger) {
  const report = standingReport(taskReportPath(root), ledger);
  if (report === null || report === UNREADABLE) return [];
  return (report.survivors ?? []).filter((finding) => finding?.class === "decide");
}

// The task's review decisions as questions, beyond the reviewers' own doubts (those come from gateFacts): only a finding
// the human decides (class decide). G:task-end weighs them under the rework limits instead (taskEndAside).
function reviewItems(root, ledger) {
  const decide = decideFindings(root, ledger);
  return decide.length === 0 ? [] : [{ step: "a reviewer", ambiguity: `A finding only you can decide survived the review: ${decide.map(findingGist).join("; ")}. Should it be reworked?`, ...REWORK_THEM, findings: decide.map(findingGist), ...structureFindingsOf(decide.map((finding) => ({ changes: finding.changes, gist: findingGist(finding) }))) }];
}

// What the task's review and coverage left on pb's own limits, each a doubt G:publish lists, never a question at a gate
// or a stop (docs/design/strict-at-the-edges.md): gaps the coverage loop left once it stalled, the review's coverage
// gaps, parts no reader read even when asked again, and a high finding past the refuter cap. Each { step, ambiguity }.
export function reviewDoubts(root, ledger, contract) {
  const title = taskTitle(ledger.task) || "A task";
  const doubts = [];
  const report = standingReport(taskReportPath(root), ledger);
  if (report === null || report === UNREADABLE) return doubts;
  const { unrefuted = [] } = report;
  const uncovered = openUncovered(report, ledger, contract);
  const high = unrefuted.filter((finding) => finding?.severity === "high");
  if (uncovered.length > 0) doubts.push({ step: "a reviewer", ambiguity: `${title}: the review did not read ${uncovered.join(", ")}, even when asked again. Ship it unreviewed there?` });
  if (high.length > 0) doubts.push({ step: "a reviewer", ambiguity: `${title}: a high-severity finding was past the refuter cap, so no one checked it: ${high.map(findingGist).join("; ")}. Ship it as it is?` });
  return doubts;
}

// Everything the task's end leaves to rework, as findings the rework limits weigh: the real problems the review left
// unfixed (the local quality points the triage would accept included: messy and style findings get their rounds too), the
// findings only the human decides, failed final checks (serious) and refactoring steps left undone (messy). A finding said
// twice is one. Each { finding, print }; accepted: what the triage accepts for another reason (a repeat, fixed later).
function taskEndFindings(root, ledger, contract) {
  const { queued, accepted } = triageUnfixed(artifactsDir(root), ledger, contract, runLaterFixJudge(root, ledger));
  const failed = failedFinalChecks(ledger).map(({ id, note }) => ({ title: `final check ${id} failed (${String(note ?? "").trim() || "no note"})`, where: "", severity: "high" }));
  const undone = undoneRefactorReason(ledger, root);
  // A review that could not see its subject is work left (serious): under auto it gets another round like any real problem.
  const unreviewed = unreviewedLenses(root, ledger, contract);
  const blind = unreviewed.length === 0 ? [] : [{ title: unreviewedText(unreviewed), where: "", severity: "high" }];
  const structure = structureLeft(ledger).map(({ text, from }) => ({ title: text, where: Array.isArray(from?.files) && from.files.length > 0 ? from.files[0] : "", severity: "medium", changes: STRUCTURE }));
  const found = [...queued, ...accepted.filter(({ note }) => note === ACCEPTED_STYLE).map(({ finding }) => finding), ...decideFindings(root, ledger), ...failed, ...blind, ...(undone === null ? [] : [{ title: undone, where: "", severity: "medium" }]), ...structure];
  const candidates = [];
  for (const finding of found) {
    const print = findingPrint(finding);
    if (!candidates.some((one) => samePrint(one.print, print))) candidates.push({ finding, print });
  }
  return { candidates, accepted: accepted.filter(({ note }) => note !== ACCEPTED_STYLE).map(({ finding, note }) => ({ finding: findingGist(finding), note })) };
}

// G:task-end under auto, weighed by the rework limits (shared-node/rework-limits.mjs) over the unit's rework ledger. What
// may have another round becomes one question pb answers rework (one round is one rework task); what the limits hold back
// while others go on is accepted with a note, and the next review judges it again. At a limit nothing is queued: what is
// left becomes one follow-up unit in the plan (followUp, named in a note for the draft), or, in a follow-up, with no plan,
// or once the unit has its follow-up, notes for the draft. A follow-up's review is held to what it carries: anything else
// it finds is a note. round: the entry the ledger records for this task end.
function taskEndAside(root, ledger, contract, unit) {
  const title = taskTitle(ledger.task) || "A task";
  const { candidates, accepted } = taskEndFindings(root, ledger, contract);
  const chain = chainOf(readReworkLedger(root), ledgerKeyOf(unit));
  const kind = unit?.openedFromReview === true ? "rework" : chain.isFollowUp ? "follow-up" : "build";
  const prints = candidates.map(({ print }) => print);
  const { kept, outside } = chain.isFollowUp ? inScope(prints, chain.carried) : { kept: prints, outside: [] };
  const current = { kind, agents: Number.isInteger(ledger.spend?.agents) ? ledger.spend.agents : 0, findings: kept };
  const { rework, left, end } = reworkDecision(chain.entries, current);
  // Its safety net's fixer was given only what is in scope (lens-attack.mjs), so what lies outside is a note even when the
  // lens rule counts it answered by the round's kept fix (Gap 15).
  const answeredOutside = chain.isFollowUp ? inScope(fixedSurvivors(root, ledger, contract).map(findingPrint), chain.carried).outside : [];
  const setDown = [...outside, ...answeredOutside.filter((print) => !outside.some((other) => samePrint(other, print)))];
  const notes = setDown.map((print) => ({ task: title, note: outsideNote(print) }));
  const round = { task: title, ...current, sent: rework };
  if (rework.length > 0) {
    const sources = candidates.filter(({ print }) => rework.includes(print)).map(({ finding }) => finding);
    const item = { step: "the final review", ambiguity: `${title} left ${rework.length === 1 ? "a problem" : `${rework.length} problems`} to rework: ${rework.map(({ gist }) => gist).join("; ")}. Should they be reworked?`, ...REWORK_THEM, distinct: true, findings: rework.map(({ gist }) => gist), ...structureFindingsOf(rework), ...placesOf(sources) };
    const held = left.map(({ gist, class: cls }) => ({ finding: gist, note: `past the rework limit for its class (${cls}): the next review judges it again` }));
    return { items: [item], accepted: [...accepted, ...held], notes, round };
  }
  if (left.length === 0) return { items: [], accepted, notes, round };
  const follows = !chain.isFollowUp && chain.followUp === null && [unit?.plan, unit?.unit].every((value) => typeof value === "string" && value !== "");
  if (!follows) return { items: [], accepted, notes: [...notes, ...left.map((print) => ({ task: title, note: leftNote(print, end) }))], round };
  // A finding a later round already resolved never opens work: what it names must still be there at the unit's head
  // (finding-standing.mjs). One pb cannot judge is carried all the same, and its line in the follow-up says so (Gap 15).
  const { standing, gone, unclear } = standingSplit(left, gitLooker(root, "HEAD"));
  const goneNotes = gone.map(({ print, why }) => ({ task: title, note: goneNote(print, end, why) }));
  if (standing.length === 0) return { items: [], accepted, notes: [...notes, ...goneNotes], round };
  const carried = standing.map((print) => ({ ...print, ...(unclear.some((one) => one.print === print) ? { unclear: unclear.find((one) => one.print === print).why } : {}) }));
  const followUp = { name: followUpName(unit.unit), place: followUpPlace(carried), findings: carried, reason: end };
  return { items: [], accepted, notes: [...notes, ...goneNotes, { task: title, note: followUpNote(followUp) }], round: { ...round, sent: standing }, followUp };
}

// Under auto with a unit open, a continue gate (or G:scope) that would ask sets every decision aside on the unit's
// questions and passes, unless pb itself is stuck (askingHold). Returns { items, accepted, notes } (items beyond the
// reviewers' own doubts and the scope lens's, which the caller adds), with G:task-end's round and followUp for the rework
// ledger (taskEndAside), or null when the gate asks as before.
export function deferredAtGate(contract, ledger, gate, root, unit) {
  if (!autoRun(ledger) || NEVER_DEFERS.includes(gate.name)) return null;
  if (gate.class !== "continue" && gate.name !== SCOPE_GATE) return null;
  if (askingHold(ledger, root) !== null) return null;
  if (gate.name === TASK_END_GATE) return taskEndAside(root, ledger, contract, unit);
  return { items: reviewItems(root, ledger), accepted: [], notes: [] };
}

// ---------- G:publish ----------

export class PublishRefused extends Error {}

// The refusals the binding and the lint can throw: a CLI reports them, and the tap puts them on the gate.
export const isBindingRefusal = (e) => e instanceof PublishRefused || e instanceof PrLintRunRefused || e instanceof PrLintConfigRefused || e instanceof GitConfigRefused;

function currentHead(root) {
  const head = headOf(root);
  if (head === null) throw new PublishRefused("git has no HEAD here, so the publish binding cannot be read");
  return head;
}
const short = (sha) => String(sha).slice(0, 7);

// The lint result as it stands for a body: missing, stale (made for another body), failed or ok.
// The body is the one on disk unless the caller passes the hash of bytes it already read (null: no body).
export function publishLint(root, bodyHash = diskBodyHash(root)) {
  const lint = existsSync(prLintPath(root)) ? parsedOrNull(prLintPath(root)) : null;
  if (lint === null) return { status: "missing", ok: false, failures: [] };
  const failures = Array.isArray(lint.failures) ? lint.failures : [];
  if (lint.bodyHash !== bodyHash) return { status: "stale", ok: false, failures };
  return { status: lint.ok === true ? "ok" : "failed", ok: lint.ok === true, failures };
}

const diskBodyHash = (root) => existsSync(prBodyPath(root)) ? sha256(readFileSync(prBodyPath(root))) : null;


// Whether the auto policy passes G:publish by itself: auto mode and the safety-net lens record of every code task. A PR lint
// that misses is pb's own limit: G:publish shows its misses (publishShown), and they never hold a finished unit.
// The unit's plan tasks the human recorded with pb human task done: pb never reviewed them. Empty with no plan to read.
export function handDoneTasks(root) {
  try {
    return handDoneTitles(unitPlanTasks(root, readUnit(root)));
  } catch {
    return [];
  }
}

const handDoneReason = (root) => {
  const titles = handDoneTasks(root);
  return titles.length === 0 ? null : `these tasks were done by hand and pb never reviewed them: ${titles.join(", ")}`;
};

export const autoPublishPasses = (ledger, root) => !isRefreshRun(ledger) && autoRun(ledger) && draftUnfixedReason(root, ledger) === null && openDraftDefects(root, ledger).length === 0 && unitHasLensRecords(readUnit(root)) && handDoneTasks(root).length === 0 && rewrittenBranch(root, readUnit(root)) === null;

// What the human reviews at G:publish outside auto: what pb decided for them while the run went on (its answers to the
// unit's questions, the config changes it applied in the unit), the notes the rework limits left, and any question
// an older pb left open. Under auto none of it holds the unit: it goes out as a draft with them in its body, and the one
// approval at the end marks the drafts ready (ARCHITECTURE.md, "Plan to PRs unattended"). A refresh run has no unit, so
// its queue is the plan-level list (unit-files.mjs queuePathOf), and every config change pb applied counts.
function queueReason(ledger, root) {
  const refresh = isRefreshRun(ledger);
  const queue = readQueue(root);
  const [questions, notes] = [refresh ? 0 : publishQuestionCount(queue), refresh ? 0 : notesOf(queue).length];
  if (questions > 0) return `questions for you are open: ${questions}`;
  if (notes > 0) return `the rework limits left notes for your review: ${notes}`;
  const decided = (refresh ? 0 : pbDecisions(queue).length) + pbConfigChanges(queue, refresh ? null : (queue?.unit ?? null)).length;
  return decided === 0 ? null : `pb decided ${decided === 1 ? "1 thing" : `${decided} things`} for you while the run went on: review ${decided === 1 ? "it" : "them"} before the pull request goes out`;
}

// The unit's questions as the doubts G:publish shows and its record keeps, each with the task that raised it.
// A probably settled one is not asked one by one: G:publish counts them in one line (settledLine).
export const unitQuestionDoubts = (root) => publishQuestions(readUnit(root)).filter((question) => question.likelySettled !== true).map(({ step, ambiguity, task }) => ({ step, ambiguity, ...(typeof task === "string" && task !== "" ? { task } : {}) }));

// The unit's end review, as G:publish shows it before the pull request goes out: any question an older pb left open, each
// question with its answer (what pb decided, or the human's word), the config changes pb applied in the unit, the findings
// accepted with a note, the open notes, and how many are probably settled. {} with no unit open.
export function endReviewFacts(root) {
  if (!existsSync(join(root, ".pairingbuddy", "run", "unit.json"))) return {};
  const unit = readUnit(root);
  const doubts = unitQuestionDoubts(root);
  const handled = handledQuestions(unit);
  const changes = pbConfigChanges(readQueue(root), unit.unit ?? null).map(({ summary }) => summary);
  const settled = likelySettledQuestions(unit).filter(({ gate }) => gate !== "plan").length;
  const accepted = Array.isArray(unit.acceptedFindings) ? unit.acceptedFindings.map(({ task, finding, note }) => ({ task, finding, note })) : [];
  const notes = notesOf(unit).map(({ task, note }) => ({ task, note }));
  const pbGaps = unitPbGaps(root, unit.unit).map(({ task, text }) => ({ ...(typeof task === "string" ? { task } : {}), text }));
  const kept = { doubts, handled, changes, accepted, notes, pbGaps };
  return { ...Object.fromEntries(Object.entries(kept).filter(([, list]) => list.length > 0)), ...(settled === 0 ? {} : { settled }) };
}

// Why the publish gate asks whatever the policy says, or null. Under auto it passes once autoPublishPasses holds; any other policy is left to policyReason.
function publishReason(ledger, root, voided) {
  if (voided === null && autoPublishPasses(ledger, root)) return null;
  return voided ?? draftUnfixedReason(root, ledger) ?? draftDefectsReason(root, ledger) ?? (autoRun(ledger) ? null : queueReason(ledger, root)) ?? handDoneReason(root) ?? (isRefreshRun(ledger) ? null : handResolved(readUnit(root)) ?? rewrittenBranch(root, readUnit(root))) ?? (isRefreshRun(ledger) ? "a pull request refresh is approved by a human" : null) ?? (autoRun(ledger) ? "no lens record yet for the safety net" : null);
}

const publishRecord = (ledger) => (Object.hasOwn(ledger.gates, PUBLISH_GATE) ? ledger.gates[PUBLISH_GATE] : undefined);

// How G:publish stands in the ledger: a human "approve", a human "keep-local", an auto pass, or no usable record.
export function publishApproval(ledger) {
  const record = publishRecord(ledger);
  if (HUMAN_SOURCES.includes(record?.source)) {
    if (record.answer === "approve") return "human";
    if (record.answer === KEEP_LOCAL) return "keep-local";
  }
  return record?.source === "auto" ? "auto" : "none";
}

// The title and labels of the draft, as an approval binds them: a hash of the title (it becomes the squash-merge
// headline) and the labels as they will be passed to gh.
export const draftBinding = (draft) => ({
  titleHash: sha256(draft.title),
  labels: draft.labels,
  coordinationHash: draft.coordination == null ? null : sha256(draft.coordination),
});

// What an approval is compared with: HEAD and the unit's change id, base and target, the body bytes (null when there is no
// body) and the draft.
export const currentBinding = (root, draft, body) => ({ ...publishFacts(root), bodyHash: body === null ? null : sha256(body), ...draftBinding(draft) });

// Whether a G:publish record carries a binding to HEAD or run/pr-body.md.
const isBound = (record) => "changeId" in record || "bodyHash" in record;

// A human approval, or an auto pass that carries a binding to HEAD or the PR body (a bare auto record is no approval).
export const isPublishApproved = (ledger) => {
  const approval = publishApproval(ledger);
  return approval === "human" || (approval === "auto" && isBound(publishRecord(ledger)));
};

// Why a G:publish approval no longer matches the current binding, or null when it still does. It binds the unit's own
// change (approval-carry.mjs changeMoveReason), never the HEAD commit.
export function staleBindingReason(record, current) {
  if (!isBound(record)) return `${VOIDED_PUBLISH_LEAD}: it carries no binding to the unit's change or run/pr-body.md`;
  const moved = (name, was, now) => (was === now ? [] : [`${name} changed from ${was ?? "none"} to ${now}`]);
  const head = changeMoveReason(record, current);
  const changes = [
    ...(head === null ? [] : [head]),
    ...(record.bodyHash === current.bodyHash ? [] : ["run/pr-body.md changed"]),
    ...(record.titleHash === current.titleHash ? [] : ["the PR title changed"]),
    ...(isDeepStrictEqual(record.labels, current.labels) ? [] : ["the PR labels changed"]),
    ...((record.coordinationHash ?? null) === current.coordinationHash ? [] : ["the coordination comment changed"]),
    ...moved("base", record.base, current.base),
    ...moved("target", record.target, current.target),
  ];
  return changes.length === 0 ? null : `${VOIDED_PUBLISH_LEAD}: ${changes.join(" and ")}`;
}

// A human or auto approval that no longer matches HEAD, run/pr-body.md or the draft's title and labels does not stand. Null when
// it does, or when there is none. `current` is the binding the caller already read, so one read serves the check and the use.
export function publishVoidReason(ledger, root, current = null) {
  if (!["human", "auto"].includes(publishApproval(ledger))) return null;
  const draft = current === null ? readDraftArtifact(root, ledger.stage) : null;
  const bound = current ?? currentBinding(root, draft, existsSync(prBodyPath(root)) ? readFileSync(prBodyPath(root)) : null);
  const record = publishRecord(ledger);
  return staleBindingReason(record, bound);
}

// The stale approval leaves the gates and is kept in voidedGates with the reason, so the audit trail shows it was given and then voided.
export function voidPublish(ledger, reason) {
  const { [PUBLISH_GATE]: record, ...kept } = ledger.gates;
  if (record === undefined) return ledger;
  return { ...ledger, gates: kept, voidedGates: [...(ledger.voidedGates ?? []), { gate: PUBLISH_GATE, record, reason }] };
}

// A later instruction wins over an approval that has not taken effect yet (ARCHITECTURE.md, Withdrawn approvals): any
// gate's record, the human's or pb's own, leaves the gates and is kept in voidedGates with the reason, who withdrew it and
// the HEAD it was withdrawn at. The ledger as it was when the gate holds no record.
export function withdrawApproval(ledger, gate, { reason, by, headSha = null, at = new Date().toISOString() }) {
  const { [gate]: record, ...kept } = ledger.gates ?? {};
  if (record === undefined) return ledger;
  return { ...ledger, gates: kept, voidedGates: [...(ledger.voidedGates ?? []), { gate, record, reason: `withdrawn by ${by}: ${reason}`, withdrawn: { by, at, headSha } }] };
}

// Why gate may not pass on its own now, or null: an approval of it was withdrawn at this HEAD, so passing it again on the
// same work would apply the withdrawn approval again. Only the human answering again moves it; new work (another HEAD)
// is judged afresh.
export function withdrawnStanding(ledger, gate, headSha) {
  if (!withdrawnAtHead(ledger, gate, headSha)) return null;
  const last = ledger.voidedGates.findLast((entry) => entry.gate === gate && entry.withdrawn !== undefined);
  return `its approval was ${last.reason}, and nothing changed since, so pb does not pass it again on its own`;
}

// A model writes the dialog, so its words are the human's only when they are the words the CLI emitted, alone in
// the call. Otherwise it could put "approve" on a description that says something else.
export const isGateQuestionCall = (asked, questions) => asked !== null && Array.isArray(questions) && questions.length === 1 && isDeepStrictEqual(questions[0], asked);

// A choice's word typed alone ("Approve", or "approve" where the question offers publish) says no more than a choice,
// and may be a choice this question does not offer, so it is taken as no answer, never as a note.
const CHOICE_WORDS = new Set([...GATE_OPTIONS, ...PUBLISH_OPTIONS].map(({ label }) => label.toLowerCase()));

// What the human typed in place of a listed choice, or null when they picked a choice or wrote nothing.
function typedText(asked, toolResponse) {
  const answer = toolResponse.answers?.[asked.question];
  if (typeof answer !== "string" || answer.trim() === "") return null;
  if (asked.options.some(({ label }) => label === answer) || CHOICE_WORDS.has(answer.trim().toLowerCase())) return null;
  return answer.trim();
}

// The answer a finished AskUserQuestion gave the pending question, or null. Typed words that are none of the choices are
// the answer the one rule gives them there (typed-answer.mjs): free text never approves anything, and is never refused.
export function gateAnswer(ledger, toolResponse) {
  const asked = pendingQuestion(ledger);
  if (!isGateQuestionCall(asked, toolResponse?.questions)) return null;
  const answer = toolResponse.answers?.[asked.question];
  if (asked.options.some(({ label }) => label === answer)) return answer;
  return typedAnswerOf(ledger, toolResponse) === null ? null : typedRule(ledger.needsHuman, "").answer;
}

// The words the human typed in place of a listed choice for the pending question, or null when they picked a choice,
// wrote nothing, or answered another question.
export function typedAnswerOf(ledger, toolResponse) {
  const asked = pendingQuestion(ledger);
  return isGateQuestionCall(asked, toolResponse?.questions) ? typedText(asked, toolResponse) : null;
}

// A redo sends the stage back and leaves no record, so the gate comes due again when the stage finishes.
export function reopenStage(ledger, name, gates) {
  const { [name]: _cleared, ...kept } = ledger.gates;
  const stage = gates.find((gate) => gate.name === name).stage;
  // The old run is over; a redone current stage must not offer it for resume.
  const current = ledger.stage.name === stage ? { ...ledger.stage, runId: null } : ledger.stage;
  return withStageStatus({ ...ledger, gates: kept, stage: current }, stage, REDO_STATUS);
}

// The G:publish approval voided for reason and the draft stage set to run again: what a refusal the approved draft itself
// causes leaves behind, so the next pr-draft run writes a new draft and the human is asked again.
export const redoDraft = (ledger, gates, reason) => reopenStage(voidPublish(ledger, reason), PUBLISH_GATE, gates);

// What the human is shown at G:publish and what an approval binds to: HEAD, the unit's own change (changeId, which a
// clean merge of the base leaves the same; approval-carry.mjs), where the unit started and where the PR goes.
export function publishFacts(root) {
  const subject = readPrSubject(root);
  const headSha = currentHead(root);
  const config = readGitConfig(root);
  return { headSha, changeId: changeIdOf(root, baseRefOf(root, subject, config.remote), subject.baseSha ?? null), base: subject.base, target: isRefreshSubject(root) ? subject.base : targetBranch(config, subject) };
}

// What an approval at G:publish binds to, from a human or from the auto policy: the commit, the body, the title and the labels, and where
// they go. It re-runs the lint, so a human approval also records when it was given over a failed one. `shown` is what gate eval showed
// (needsHuman.shown): whenever it is passed, by a human answer or by the auto pass, the unit's own change must still be the
// one shown (approval-carry.mjs changeMoveReason), or what is approved is not what was shown. The body hash is not compared: the human may edit the body at the gate (D20), so it
// binds at answer time, after the lint re-run.
export function publishBinding(root, ledger, shown = null) {
  const facts = publishFacts(root);
  const why = shown === null ? null : changeMoveReason(shown, facts);
  if (why !== null) throw new PublishRefused(`HEAD moved since the question: G:publish was shown ${short(shown.headSha)} and HEAD is ${short(facts.headSha)}, so nothing was approved (${why.split(": ").at(-1)})`);
  const draft = readDraftArtifact(root, ledger.stage);
  const lint = runPrLint(root, draft.title, draft.labels ?? []);
  const failed = lint.ok ? {} : { lintOk: false, lintFailures: lint.failures };
  return { ...facts, bodyHash: lint.bodyHash, ...draftBinding(draft), ...failed };
}

// The gate record of an approval, from a human or the auto policy. A publish approval carries its binding.
export const approvalRecord = (source, binding = {}) => ({ source, answer: "approve", ...binding });

// The open doubts the question at this gate named, kept on the answer's record so the report can show what was approved past.
const askedDoubts = ({ needsHuman }, name) => (needsHuman?.gate === name && Array.isArray(needsHuman.doubts) && needsHuman.doubts.length > 0 ? { doubts: needsHuman.doubts } : {});

// How long the question at this gate waited on the human, kept on the answer's record: that time is no working time. Only a
// question that recorded when it was asked (needsHuman.askedAt) has a wait; an older ledger's records stay as they were.
const waitedFor = ({ needsHuman }, name, answeredAt) => (needsHuman?.gate === name && typeof needsHuman.askedAt === "string" ? { askedAt: needsHuman.askedAt, answeredAt } : {});

// An answered wait whose gate record goes away or is replaced, kept in gateWaits so the time stays waiting and never reads as work.
const keptWait = (ledger, name, { askedAt, answeredAt }) =>
  typeof askedAt === "string" && typeof answeredAt === "string" ? { ...ledger, gateWaits: [...(ledger.gateWaits ?? []), { gate: name, askedAt, answeredAt }] } : ledger;

// What a human's answer to the asking gate does to the ledger. A publish answer is an approval that carries its binding.
// A redo clears the gate's record; its wait moves to gateWaits.
export function recordAnswer(ledger, name, answer, gates, binding = {}, answeredAt = new Date().toISOString()) {
  const asked = { ...ledger, needsHuman: null };
  const waited = waitedFor(ledger, name, answeredAt);
  if (answer === "redo") return reopenStage(keptWait(asked, name, waited), name, gates);
  if (name === PUBLISH_GATE && answer === REVIEW_FIRST_LABEL) return { ...keptWait(asked, name, waited), mergeReview: { asked: "human", at: answeredAt } };
  if (name === PUBLISH_GATE && answer === REWORK_FIRST_LABEL) return { ...keptWait(asked, name, waited), defectRework: { asked: "human", at: answeredAt } };
  if (answer === PUBLISH_LABEL) return { ...asked, gates: { ...ledger.gates, [name]: { ...approvalRecord("human", binding), ...askedDoubts(ledger, name), ...waited } } };
  if (answer === KEEP_LOCAL_LABEL) return { ...asked, gates: { ...ledger.gates, [name]: { source: "human", answer: KEEP_LOCAL, ...waited } } };
  const recorded = { ...asked, gates: { ...ledger.gates, [name]: { source: "human", answer, ...(answer === "approve" ? askedDoubts(ledger, name) : {}), ...waited } } };
  return answer === "stop" ? { ...recorded, stop: { code: HUMAN_STOPPED, reason: `the human answered stop at ${name}`, seq: ledger.seq + 1 } } : recorded;
}

// ---------- redo feedback ----------

function guidanceFile(path) {
  if (!existsSync(path)) return { guidance: [] };
  const file = parsedOrNull(path);
  if (!Array.isArray(file?.guidance)) throw new Error(`${path} holds no guidance list, so a redo's feedback was not added to it`);
  return file;
}

// Only tool_response counts, as for the answer: it holds what the human wrote. null when they wrote nothing.
function writtenWith(toolResponse, asked) {
  const notes = toolResponse.annotations?.[asked.question]?.notes;
  const written = [typedText(asked, toolResponse), typeof notes === "string" && notes.trim() !== "" ? notes.trim() : null].filter((text) => text !== null);
  return written.length > 0 ? written.join("\n") : null;
}

// The guidance entries root holds, [] with no file. Throws on a file that holds no guidance list: it is someone's.
export const guidanceIn = (root) => guidanceFile(configFileOf(root, "human-guidance.json")).guidance;

// root's guidance as change makes it from the list there, keeping the rest of the file.
function changeGuidance(root, change) {
  const path = configFileOf(root, "human-guidance.json");
  const file = guidanceFile(path);
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ ...file, guidance: change(file.guidance) }, null, 2)}\n`);
  renameSync(temp, path);
}

// Adds entries after root's guidance, keeping the rest of the file.
export const appendGuidance = (root, entries) => changeGuidance(root, (guidance) => [...guidance, ...entries]);

// What names a redo's note: the stage sent back, the gate and the attempt sent back. The note and its taking back both
// read it, so an approval that undoes a redo removes that redo's note and no other.
const redoNoteName = (gates, gate, attempt) => ({ agent: gates.find(({ name }) => name === gate).stage, context: `redo at ${gate} of attempt ${attempt}` });

// The one rule for a redo, whichever way the human gave it (the in-session answer, pb human parked): a note in the
// guidance of the root that holds the unit sent back, which its stage agents read, so the redo reaches the next attempt
// (Data flow step 11). A redo with no words still tells the next attempt that the last one was sent back. ledger is the
// one that asked; written is what the human wrote, or null.
export function redoNote(ledger, gates, written = null, timestamp = new Date().toISOString()) {
  const gate = ledger.needsHuman.gate;
  const { agent, context } = redoNoteName(gates, gate, ledger.stage.attempt);
  const feedback = written ?? `The human sent ${agent} back at ${gate} with no note, after attempt ${ledger.stage.attempt}. Do not repeat that result.`;
  return { agent, timestamp, context, feedback };
}

export const addRedoNote = (root, ledger, gates, written = null) => appendGuidance(root, [redoNote(ledger, gates, written)]);

// guidance without the note of the redo an approval undid (before still sent back, after no longer), so the next run
// never follows a redo the human took back. Only the newest such note goes; a note carried over from another task stays.
export function withoutRedoNote(guidance, before, after, gates) {
  const undone = reopenedGate(gates, before);
  if (undone === undefined || reopenedGate(gates, after) !== undefined) return guidance;
  const { agent, context } = redoNoteName(gates, undone.name, before.stage.attempt);
  const at = guidance.findLastIndex((entry) => entry.agent === agent && entry.context === context && entry.persistent !== true);
  return at === -1 ? guidance : guidance.toSpliced(at, 1);
}

// Takes the undone redo's note out of root's guidance, which holds the unit the approval answered.
export function takeBackRedoNote(root, before, after, gates) {
  const guidance = guidanceIn(root);
  const left = withoutRedoNote(guidance, before, after, gates);
  if (left !== guidance) changeGuidance(root, () => left);
}

export const appendRedoFeedback = (root, ledger, gates, toolResponse) => addRedoNote(root, ledger, gates, writtenWith(toolResponse, ledger.needsHuman.question));

// What the human wrote with their answer to the pending question (typed words, a choice's notes), or null.
export const writtenFor = (ledger, toolResponse) => writtenWith(toolResponse, ledger.needsHuman.question);

// A human's way past any answer: it undoes a redo that has not restarted, and the stop this gate's answer set.
export function recordApproval(ledger, name, gates, binding = {}, answeredAt = new Date().toISOString(), source = "human-cli") {
  const reopened = reopenedGate(gates, ledger);
  const restored = reopened?.name === name ? withStageStatus(ledger, reopened.stage, "done") : ledger;
  const stoppedHere = Object.hasOwn(ledger.gates, name) && ledger.gates[name].answer === "stop";
  const kept = keptWait(restored, name, ledger.gates[name] ?? {});
  return { ...kept, needsHuman: null, stop: stoppedHere ? null : ledger.stop, gates: { ...ledger.gates, [name]: { ...approvalRecord(source, binding), ...askedDoubts(ledger, name), ...waitedFor(ledger, name, answeredAt) } } };
}
