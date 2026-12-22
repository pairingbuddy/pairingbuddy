// The facts a gate question shows, read by pb gate eval from where the run already keeps them, so the stored question
// carries them and no session can change or misreport them. A fact that cannot be read is left out, never guessed.
// Node built-ins only.
import { suggestedAnswers } from "./questions.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { REVIEWER, findingGist, firstSentence, keptFixLenses, openDoubts, triageUnfixed } from "./gates.mjs";
import { findingOutcomes, lensOfFinding, lensOfPart } from "./lens-merge.mjs";
import { mostOpen, samePlaceGroups } from "./lens-round.mjs";
import { plainName } from "./plain-names.mjs";
import { headOf, treeOfCommit } from "./checkpoint.mjs";
import { fullRunStanding } from "./full-suite.mjs";
import { flakyRows } from "./flaky.mjs";
import { finalCheckResults } from "./final-check-results.mjs";
import { isClosedCycle } from "./cycle-route.mjs";
import { returnFileKey } from "./stages.mjs";
import { keptIntakeReturn, lensRoundAt, readReturn, returnsAt, scenariosKey } from "./stage-run.mjs";
import { familyRows, finalCheckRows, scenarioRows } from "./standing-scenarios.mjs";

const artifactsDirOf = (root) => join(root, ".pairingbuddy", "run", "task", "artifacts");

const text = (value) => (typeof value === "string" && value.trim() !== "" ? value : undefined);

function typeFacts(root, ledger) {
  const content = keptIntakeReturn(artifactsDirOf(root), ledger.stage.attempt)?.content;
  const facts = { rationale: text(content?.rationale), ambiguity: text(content?.ambiguity) };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined));
}

// The final checks of the scenarios that stand in a run's artifacts folder, as G:scenarios shows them; undefined when none.
export function standingFinalChecks(artifactsDir, ledger) {
  try {
    const key = scenariosKey(artifactsDir, ledger);
    return key === null ? undefined : finalCheckRows(readReturn(artifactsDir, key)?.final_checks);
  } catch {
    return undefined;
  }
}

function scenarioFacts(root, ledger) {
  const dir = artifactsDirOf(root);
  const key = scenariosKey(dir, ledger);
  const standing = key === null ? undefined : readReturn(dir, key);
  const scenarios = scenarioRows(standing?.scenarios);
  const finalChecks = finalCheckRows(standing?.final_checks);
  const family = familyRows(standing);
  return { ...(scenarios === undefined ? {} : { scenarios }), ...(finalChecks === undefined ? {} : { finalChecks }), ...(family === undefined ? {} : { family }) };
}

// One fact, or undefined when it cannot be read: one broken file leaves only its own line out.
function fact(read) {
  try {
    return read();
  } catch {
    return undefined;
  }
}

const stateJson = (root, name) => JSON.parse(readFileSync(join(root, ".pairingbuddy", name), "utf8"));

// The run's own task as the ledger stored it at run open, up to its first blank line (its description). Never task.json,
// which a run of another task can have left (shared-node/run-task.mjs).
const goalOf = ({ task }) => text(typeof task === "string" ? task.split("\n\n")[0] : undefined);

// The files pb snapshot recorded as changed: the task's own changes in a task run, the unit's in a publish run.
function changedFiles(root) {
  const changed = stateJson(root, "run/changed.json");
  if (!Array.isArray(changed) || changed.length === 0) return undefined;
  const paths = changed.map((entry) => text(entry?.path));
  return paths.includes(undefined) ? undefined : paths;
}

// The tests the TDD cycle closed: RED and GREEN, or a covered pass. The CLI wrote these, so no model can add one.
function closedTests({ tests: { perTest } }) {
  if (perTest === null || typeof perTest !== "object") return undefined;
  const closed = Object.values(perTest).filter(isClosedCycle);
  return closed.length;
}

// The full suite passed on HEAD's content (full-suite.mjs), the one reading every end and gate shares.
const fullSuitePassed = (root, { tests: { full } }) => {
  const head = headOf(root);
  return fullRunStanding(full, head, treeOfCommit(root, head)) === "green" ? true : undefined;
};
const lintNoteOf = ({ tests: { full } }) => (typeof full?.lint === "string" ? full.lint : undefined);
// The failures the task's baseline already had, which the full run was excused (judgedRecord in test-run.mjs).
const preexistingOf = ({ tests: { full } }) => (Array.isArray(full?.preexisting) && full.preexisting.length > 0 ? full.preexisting : undefined);

// The tests of the full run that failed and then passed on the same tree (shared-node/flaky.mjs), which it did not count.
const flakyOf = ({ tests: { full } }) => { const rows = flakyRows(full); return rows.length > 0 ? rows : undefined; };

// The final checks the session ran and recorded with pb final-check, newest per check.
const ranFinalChecksOf = (ledger) => { const results = finalCheckResults(ledger); return results.length > 0 ? results : undefined; };

// The lens that reads the change against the repo's docs and plan: the safety net's goal check.
const GOAL_LENS = "corpus-misalignment";

// A finding told short: the lens's title, or its claim's first sentence whole, since a cut sentence cannot be judged.
const gistOf = ({ title, claim }) => text(title) ?? firstSentence(claim);

// What became of each finding of the stage's lens round, by the rule the stage's return gives the session. A round
// with no lens recorded has no review to tell.
function reviewOf(root, ledger) {
  const dir = artifactsDirOf(root);
  if (!returnsAt(dir, ledger.stage).some(({ role }) => role === "lens")) return undefined;
  const round = lensRoundAt(dir, ledger.stage, ledger.taskType, undefined, ledger);
  const outcomes = findingOutcomes(round, keptFixLenses(dir, ledger.stage, ledger));
  const byId = new Map([...round.survivors, ...round.refuted, ...round.unrefuted].map((finding) => [finding.id, finding]));
  const goalCheck = outcomes
    .filter(({ id, outcome }) => lensOfPart(lensOfFinding({ id })) === GOAL_LENS && outcome !== "not a real problem")
    .map(({ id, outcome }) => ({ gist: gistOf(byId.get(id)), outcome }))
    .filter(({ gist }) => gist !== null);
  // Counted as the pane and the report show them: findings told once for the same lines are one issue, at its most open outcome.
  const review = samePlaceGroups(outcomes).map((group) => mostOpen(group.map(({ outcome }) => outcome)));
  return { review, ...(goalCheck.length > 0 && { goalCheck }) };
}

// The real problems the review left unfixed that the human decides, one line each, which G:task-end names and asks about
// outside auto (under auto with a unit open they wait on the unit's questions instead).
function unfixedOf(root, ledger, contract) {
  const { queued } = triageUnfixed(artifactsDirOf(root), ledger, contract);
  return queued.length > 0 ? queued.map(findingGist) : undefined;
}

// The unfixed findings the triage accepted with a note: shown, never asked about.
function acceptedOf(root, ledger, contract) {
  const { accepted } = triageUnfixed(artifactsDirOf(root), ledger, contract);
  return accepted.length > 0 ? accepted.map(({ finding, note }) => ({ finding: findingGist(finding), note })) : undefined;
}

function taskEndFacts(root, ledger, contract) {
  const facts = {
    goal: fact(() => goalOf(ledger)),
    files: fact(() => changedFiles(root)),
    tests: fact(() => closedTests(ledger)),
    passing: fact(() => fullSuitePassed(root, ledger)),
    lint: fact(() => lintNoteOf(ledger)),
    preexisting: fact(() => preexistingOf(ledger)),
    flaky: fact(() => flakyOf(ledger)),
    finalChecks: fact(() => ranFinalChecksOf(ledger)),
    unfixed: fact(() => unfixedOf(root, ledger, contract)),
    accepted: fact(() => acceptedOf(root, ledger, contract)),
    ...fact(() => reviewOf(root, ledger)),
  };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined));
}

const READERS = { "G:type": typeFacts, "G:scenarios": scenarioFacts, "G:task-end": taskEndFacts };

const REVIEW_ROLES = ["lens", "refuter"];

// The step a return came from, in plain words: a reviewer for a lens or refuter, else its agent's name, else its stage's.
const stepOf = (file) => {
  const key = returnFileKey(file);
  if (REVIEW_ROLES.includes(key?.role)) return REVIEWER;
  return plainName(key?.role ?? "") ?? plainName(key?.stage ?? "");
};

const reviewedStage = (file) => {
  const key = returnFileKey(file);
  return REVIEW_ROLES.includes(key?.role) && typeof key.stage === "string" ? { stage: key.stage } : {};
};

// Every open doubt in full, with the step that had it. One that cannot be told leaves them all out, so none is hidden.
function doubtsOf(root, ledger, contract) {
  const open = openDoubts(contract, ledger, root);
  if (open === null || open.length === 0) return undefined;
  // A reviewer's doubt keeps the stage it reviewed, so the report can say which review raised it.
  // Agents write these returns: only the fields the ledger knows go in, and the answers as the dialog can offer them.
  const doubts = open.map(({ file, ambiguity, options }) => {
    const suggested = suggestedAnswers(options);
    return { step: stepOf(file), ...reviewedStage(file), ambiguity: text(ambiguity), ...(suggested.length > 0 ? { options: suggested } : {}) };
  });
  return doubts.every(({ step, ambiguity }) => step !== undefined && ambiguity !== undefined) ? doubts : undefined;
}

// A gate's reader that fails as a whole leaves its facts out: the question still asks, with less to show.
// The contract settles which doubts a human already approved; without it no doubt is read.
export function gateFacts(gate, root, ledger, contract) {
  const doubts = contract === undefined ? undefined : fact(() => doubtsOf(root, ledger, contract));
  return { ...(fact(() => READERS[gate]?.(root, ledger, contract)) ?? {}), ...(doubts === undefined ? {} : { doubts }) };
}
