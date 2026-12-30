// What the pane, the band and /pb-questions show of the parked units that wait on the human, and the choices the human has
// for each. Pure, with no node: imports, so the mod can load it. The CLI's pb human parked records each choice.
import { composeAsk, goOnHelps, lineChoices, stopEvidence, withoutRecommended } from "./ask-evidence.mjs";
import { STALL_AFTER, offeredFor, retryCause, takeUpInputs } from "./auto-route.mjs";
import { HUMAN_STOPPED } from "./stop-codes.mjs";
import { autoRunOf } from "./auto-mode.mjs";
import { currentCommentWording } from "./pr-comment.mjs";
import { parkedPaths } from "./parked-paths.mjs";
import { recheckCause, staleCause } from "./stale-stop.mjs";
import { unitOfBranch } from "./plan-text.mjs";
import { parsePlan } from "./plan.mjs";
import { handResolved } from "./publish.mjs";
import { answeredQuestions } from "./questions.mjs";
import { dependencyChainOf } from "./stack.mjs";
import { humanStepWaitWords, promotesToMain, unitsBeforeHumanStep } from "./human-step.mjs";
import { typedRule } from "./typed-answer.mjs";

export const PUBLISH_CHOICE = "Publish";
export const KEEP_LOCAL_CHOICE = "Keep it local";
export const GO_ON_CHOICE = "Go on";
// A publish held by files resolved by hand: pb reviews them first (reviewsMerge), and asks again after.
export const REVIEW_CHOICE = "Review them first";

// The word pb human parked takes for a choice shown here; typed words for a unit waiting to publish are a rework.
// A human task's one choice, once the person did it: pb records it done, which ticks its box.
export const DID_IT_CHOICE = "I did it";
export const CHOICE_WORDS = { [PUBLISH_CHOICE]: "publish", [KEEP_LOCAL_CHOICE]: "keep-local", [GO_ON_CHOICE]: "go-on", [DID_IT_CHOICE]: "done", [REVIEW_CHOICE]: "review" };

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// The human task's answer, once they did it: pb records its first pending task done, which ticks its box (cli/pb.mjs).
export const TASK_DONE_ANSWER = "done";

// How the ask names each answer: a choice's label, or the words the ask says it in.
export const ANSWER_NAMES = { publish: PUBLISH_CHOICE, "keep-local": KEEP_LOCAL_CHOICE, "go-on": GO_ON_CHOICE, done: DID_IT_CHOICE, review: REVIEW_CHOICE, rework: "type what should change" };

// The word pb human parked takes for a question's choice: its label in lower case, one word ("Go on" is go-on).
export const answerWord = (label) => String(label).trim().toLowerCase().replace(/\s+/g, "-");

// The word pb human parked takes for what the human picked in /pb-questions' dialog for a parked unit, or null when the
// reply is none of its choices (typed words, which for a unit waiting to publish are a rework).
export function replyWord(wait, reply) {
  if (!(wait?.options ?? []).includes(reply)) return null;
  const label = withoutRecommended(reply);
  return Object.hasOwn(CHOICE_WORDS, label) ? CHOICE_WORDS[label] : answerWord(label);
}

// The answers that apply to a parked unit: the pb human parked words, or TASK_DONE_ANSWER for a human task. Every parked unit has
// at least one. go-on applies to every unit that waits on no question of its own (a stop, a hold pb set, pb's own failure
// with or without retries left, a unit set aside): it clears the hold and puts the unit back in the queue. A question's
// choices are its labels as words (answerWord), so "Go on" at a wait after the human's stop is go-on there too.
// context: { refusal } the parked copy's kept refusal (run/human-wait.json), whose lines are the answers of a unit set
// aside on a line only the human types.
export function parkedAnswers(entry, ledger, context = {}) {
  // A hold the session set (pb unit park --hold) is released by go-on, or by the rework it waits for.
  if (isHeld(entry)) {
    const { hold: _hold, ...free } = entry;
    return [...new Set(["go-on", "rework", ...parkedAnswers(free, ledger, context)])];
  }
  if (entry?.kind === "publish" && parkedRoute(entry, ledger, context) === null) return ["publish", "keep-local", ...(reviewOffered(entry, ledger, context) ? ["review"] : []), "rework"];
  if (entry?.kind === "decision" && ledger?.needsHuman) {
    const labels = (ledger.needsHuman.question?.options ?? []).map(({ label }) => label).filter((label) => typeof label === "string");
    const words = labels.length > 0 ? labels.map(answerWord) : ["approve", "redo", "stop"];
    const typed = typedWord(ledger.needsHuman);
    return words.includes(typed) ? words : [...words, typed];
  }
  if (entry?.kind === "human-task" && typeof entry.why === "string") return [TASK_DONE_ANSWER];
  const lines = heldOnLine(entry, ledger, context.refusal) ? lineChoices(context.refusal).map(({ word }) => word) : [];
  return [...lines, "go-on"];
}

// A unit the session parked with a hold for the human (pb unit park --hold '<why>'): it waits on them, whatever its next step.
export const isHeld = (entry) => typeof entry?.hold?.reason === "string";
const HELD_TYPED = { word: "rework", does: "say what should change first: pb reworks it, then asks again." };

// A unit pb set aside, with no stop and no question in its run, on a refusal whose way through is a line only the human
// types: the question is that line's, not Go on (live, 2026-12-16: a config accept hid behind "Go on").
const heldOnLine = (entry, ledger, refusal) => entry?.kind === "decision" && setAside(entry, refusal) && !ledger?.stop && !ledger?.needsHuman && lineChoices(refusal).length > 0;

// A hold pb set with no stop and no question in the run: the entry's own (a loop, a crash, pb's own failure), or a refusal
// kept in the parked copy (run/human-wait.json), which holds the unit whatever the entry says (movable.mjs holdFacts).
const keptRefusal = (refusal) => (Array.isArray(refusal?.lines) && refusal.lines.length > 0) || typeof refusal?.verb === "string";
const setAside = (entry, refusal) => entry?.held === true || entry?.selfFault === true || keptRefusal(refusal);

// The parked unit's name as the plan has it: a unit opened from its pull request knows only its branch, and the plan's
// PR: line names that branch under the unit's heading (live, 2026-12-16: "feat/worktrees-by-default" for T11w).
const slugOf = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export function parkedUnitName(entry, planText = null) {
  const named = typeof entry?.unit === "string" && entry.unit !== "" && entry.unit !== entry.branch && entry.unit !== slugOf(entry.branch) ? entry.unit : null;
  return named ?? unitOfBranch(planText, entry?.branch) ?? entry?.unit ?? entry?.branch ?? "a unit";
}

// What words typed in place of a choice do for a parked unit, by the one rule (typed-answer.mjs): { word, does }, word the
// answer pb human parked records them as (pb human parked <id> <word> <words>), does what the help line says of it. A unit
// waiting to publish takes them as what to rework.
const typedWord = (needsHuman) => answerWord(typedRule(needsHuman, "").answer);
const PUBLISH_TYPED = { word: "rework", does: "say what should change first: pb reworks it, then asks again." };
const typedAt = (needsHuman) => ({ word: typedWord(needsHuman), does: typedRule(needsHuman, "").does });

// A question asked while the unit was open may name the line for the open unit (pb human approve <gate>); once the unit is
// parked only pb human parked answers it, so the line names that, with the rest of the typed line kept as it was.
export function parkedQuestionText(text, { id, kind }, gate) {
  return String(text ?? "").replaceAll(`human approve ${gate}`, `human parked ${id} ${kind === "publish" ? "publish" : "approve"}`);
}

// A G:publish question stored before only the unit's own answered questions were listed (questions.mjs handledQuestions)
// may hold the plan's answered lines, about another unit's work: they are left out of the parked unit's ask.
const PLAN_ANSWERED = /^Answered by (you|pb) \(the plan\): /;
const ownLines = (text) => String(text ?? "").split("\n").filter((line) => !PLAN_ANSWERED.test(line)).join("\n");

// A parked unit as the human is asked about it, or null when it waits on nobody. entry is its parked.json, ledger its run's
// ledger (null when it has none). Every path the ask names is the parked unit's own copy (parked-paths.mjs): the run's
// files under the root belong to whatever unit is open now.
// context: { build } pb's build now (shared-node/pb-build.mjs), { refusal } the parked copy's kept refusal, { planText } the
// plan, for the unit's name. A unit pb takes up again on its own (its own failure with retries left, or pb changed since
// it stopped) waits on nobody: pb decides that, so the human is not asked.
export function parkedWait(entry, ledger, context = {}) {
  const wait = waitOf(entry, ledger, context);
  return wait === null ? null : { ...wait, what: parkedPaths(wait.what, entry.id), ask: parkedPaths(wait.ask, entry.id) };
}

function waitOf(entry, ledger, context) {
  if (parkedRoute(entry, ledger, context) !== null) return null;
  const base = { id: entry?.id, unit: parkedUnitName(entry, context.planText), kind: entry?.kind };
  if (isHeld(entry)) return { ...base, what: `held: ${oneLine(entry.hold.reason)}`, ask: `"${base.unit}" is held for you: ${oneLine(entry.hold.reason)}. pb does not take it up on its own while the hold stands. Pick ${GO_ON_CHOICE} to release it, or type what should change first: pb reworks it, then asks again.`, options: [GO_ON_CHOICE], typed: HELD_TYPED };
  // A publish unit pb does not take up on its own waits for the human's approval, asked from its ledger's question or,
  // with none there, from the question its parked entry kept (live, 2026-12-17: two finished pull requests showed nowhere).
  if (entry?.kind === "publish") {
    const stored = ledger?.needsHuman?.gate === "G:publish" ? ledger.needsHuman.question?.question : undefined;
    const asked = parkedQuestionText(oneLine(currentCommentWording(ownLines(stored ?? entry.question?.question ?? ""))), entry, "G:publish");
    const review = reviewOffered(entry, ledger, context);
    const pick = review ? `Pick ${PUBLISH_CHOICE}, ${KEEP_LOCAL_CHOICE} or ${REVIEW_CHOICE} (pb reviews the files resolved by hand in its base merge, then asks again)` : `Pick ${PUBLISH_CHOICE} or ${KEEP_LOCAL_CHOICE}`;
    return { ...base, what: "its pull request waits for your approval", ask: `"${base.unit}" is ready and waits for your approval to publish it. ${asked}\n\n${pick}, or type what should change first: pb reworks it, then asks again.`, options: [PUBLISH_CHOICE, KEEP_LOCAL_CHOICE, ...(review ? [REVIEW_CHOICE] : [])], typed: PUBLISH_TYPED };
  }
  if (entry?.kind === "decision" && ledger?.needsHuman) {
    const options = (ledger.needsHuman.question?.options ?? []).map(({ label }) => label).filter((label) => typeof label === "string");
    return { ...base, what: `it waits for you at ${ledger.needsHuman.gate}`, ask: parkedQuestionText(`"${base.unit}" waits for you at ${ledger.needsHuman.gate}: ${oneLine(ledger.needsHuman.reason)}. ${oneLine(ledger.needsHuman.question?.question)}`, entry, ledger.needsHuman.gate), options, typed: typedAt(ledger.needsHuman) };
  }
  // The run's stop, or the one pb unit park recorded for a run parked once its stop was cleared (a stage failed, no rerun).
  const stopped = ledger?.stop ?? entry?.stopRecord;
  if (entry?.kind === "decision" && stopped) return { ...base, what: "its run stopped", ...stopAsk(base, entry, stopped, context) };
  // A hold pb set with no stop and no question in the run: a line only the human types, else a loop, a crash, a refusal.
  if (entry?.kind === "decision" && setAside(entry, context.refusal)) {
    if (heldOnLine(entry, ledger, context.refusal)) return { ...base, what: "it waits on a line only you type", ...lineAsk(base, entry, context.refusal) };
    return { ...base, what: "pb set it aside", ...heldAsk(base, entry) };
  }
  if (entry?.kind === "human-task") {
    const why = typeof entry.why === "string" ? entry.why : "its next task is a human task";
    return { ...base, what: why, ask: `"${base.unit}" waits for you: ${why}. Do it, then pick ${DID_IT_CHOICE}; pb takes the unit up again at the next task boundary.`, options: [DID_IT_CHOICE] };
  }
  return null;
}

// The routes pb owns for a parked unit that waits on nobody, each named for pb status and pb human parked list.
export const ROUTES = {
  approved: "the human answered its G:publish, so pb takes it up at the next task boundary to publish it or keep it local",
  work: "it needs work first (an answer to act on, or a task added to it), which pb takes up at the next task boundary",
  "retry-later": "pb set it aside for its own failure and tries it once more, with a note on what went wrong, once no other work is left",
  "new-build": "pb itself changed since it stopped, so pb takes it up once more on the new build before asking the human",
  "new-base": "its base moved over the unit's own files, so pb takes it up once more on that base before asking the human",
  "go-on": "the human said go on, so pb takes it up at the next task boundary",
  free: "nothing holds it any more (its run has no stop, no question and no hold), so pb takes it up at the next task boundary",
  ticked: "its [HUMAN] task is no longer its next task in the plan, so pb takes the unit up at the next task boundary",
  aside: "pb set it aside for another unit and takes it up at the next task boundary",
  "stale-stop": "the stop it was parked on no longer holds at its HEAD (a check pb recorded there shows its cause gone), so pb clears it, records the clearing and takes the unit up at the next task boundary",
  recheck: "the stop it was parked on was recorded at an older commit and no full run is recorded at its HEAD yet, so pb takes it up to run the suites there (pb test --full) instead of asking",
  settle: "it is stuck (a stop past its retries, a cap, a refusal, a loop, or a question a draft can carry) and no retry brings anything new, so in auto mode pb settles it itself: it keeps the unit's green work, names the open part as a doubt in the draft pull request, and goes on",
  "auto-publish": "no human answers in this session (auto mode), so pb takes it up to publish it as a draft pull request, kept for the one approval at the end that marks the drafts ready",
  "auto-gate": "no human answers in this session (auto mode), so pb takes it up and answers its gate question itself, as it does in an open run under auto, recording the answer for the end review",
  "held-base": "it was held for the human, and its base moved since the hold was set, which may bring what it waited for, so pb takes it up once to take the base in and try again",
  "waits-on-root": "it stacks on a unit that is not published yet, so its publish would be refused: pb takes that root unit up first, and this unit goes on once it is out",
  "parent-published": "the unit it stacks on is published now, so pb takes it up once to take that base in and go on, a hold of the session's included",
  "merge-review": "files were resolved by hand in a merge of its base and pb never reviewed them, so pb takes it up to review just those files (a task that checks the merge kept both sides' work), then it goes on to publish",
};
const routed = (route, why = ROUTES[route]) => ({ route, why });

const HUMAN_SOURCES = ["human", "human-cli"];
const APPROVALS = ["approve", "keep-local"];
const pendingTasks = (planUnit) => (planUnit?.tasks ?? []).filter(({ checked, skipped }) => !checked && !skipped);
const unitsOf = (planText) => {
  try {
    return planText ? parsePlan(planText).units : null;
  } catch {
    return null;
  }
};
// The plan unit's first task still to do, or undefined (no plan, no such unit, nothing left).
export const firstPendingTask = (units, name) => pendingTasks(units?.find((unit) => unit.unit === name))[0];

// The work a unit's next task is, by its title: a mend (its suite or its base merge's conflicts), a rework (an answer that
// changes done work), else null.
export const workOf = (task) => (task === undefined ? null : /^Mend \d+ in /.test(task.title) ? "mend" : /^Rework \d+ in /.test(task.title) ? "rework" : null);

// How a parked publish unit stands, the one rule pb status (parked.mjs entryFacts) and what the human sees both read:
// approved (the human answered its G:publish: publish or keep it local), needsWork (an answer to act on, a task added to
// it, a parent that moved) and its work, and waiting: only the human's approval moves it. A cause pb already took it up
// for at this head, back unchanged, is spent (auto-route.mjs offeredFor), so it waits on the human again.
// answered: the unit has an answered question to act on; first: its plan's next task; parentMoved: its local parent moved.
export function publishStanding(entry, ledger, { answered = false, first, parentMoved = false } = {}) {
  const record = ledger?.gates?.["G:publish"];
  const approvedNow = HUMAN_SOURCES.includes(record?.source) && APPROVALS.includes(record.answer);
  const needsWorkNow = answered || (first !== undefined && first.human !== true) || parentMoved;
  const work = workOf(first) ?? (answered ? "rework" : null);
  const cause = needsWorkNow ? `work:${work ?? "other"}:${entry?.head ?? ""}` : approvedNow ? `approved:${entry?.head ?? ""}` : null;
  const spent = cause !== null && offeredFor(entry, cause);
  const needsWork = needsWorkNow && !spent;
  const approved = approvedNow && !spent;
  return { waiting: spent || (!needsWork && !approved), approved, needsWork, work: needsWork ? work : null, cause: spent ? null : cause };
}

// How a parked [HUMAN] task stands: ticked when the plan reads and its unit's next task is not a human one any more, later
// with the units not done that its step waits for (human-step.mjs, the one rule), else waiting for the human.
export function humanTaskStanding(entry, units, parked = []) {
  if (Array.isArray(units) && firstPendingTask(units, entry?.unit)?.human !== true) return { waiting: false, ticked: true, later: [] };
  const later = unitsBeforeHumanStep(units, entry?.unit, { parked: parked.filter((name) => name !== entry?.unit) });
  return { waiting: later.length === 0, ticked: false, later };
}

// Whether pb judges a parked unit in auto mode. autoNowIn: the caller's verdict for the session now (context.auto: the
// open run's, or with no run open the session's record, shared-node/session-mode.mjs autoNow); the views pass none. A
// publish or a gate question is taken up on that verdict alone: the unit's own ledger says what the session it was parked
// in was, and a human present now answers it. autoFor: settling also reads the unit's own ledger, as it always has.
const autoNowIn = (context) => context?.auto === true;
const autoFor = (ledger, context) => autoNowIn(context) || autoRunOf(ledger);

// A later instruction from the human stands over pb's own answer (ARCHITECTURE.md, Withdrawn approvals): an approval of
// the gate withdrawn at this HEAD, or a G:publish question asked again because the approval given no longer holds.
export const VOIDED_PUBLISH_LEAD = "the G:publish approval no longer holds";
export function withdrawnAtHead(ledger, gate, headSha) {
  const last = (ledger?.voidedGates ?? []).findLast((entry) => entry?.gate === gate && entry.withdrawn !== undefined);
  return last !== undefined && typeof headSha === "string" && last.withdrawn?.headSha === headSha;
}
const laterInstruction = (entry, ledger, gate) => withdrawnAtHead(ledger, gate, entry?.head) || String(ledger?.needsHuman?.reason ?? "").includes(VOIDED_PUBLISH_LEAD);

// In auto mode no human answers, so a parked unit waiting only on its G:publish approval goes out as a draft pull request
// (shared-node/drafts.mjs), kept for the one approval at the end: pb unit switch hands G:publish to the auto policy, which
// passes it once its own checks hold. Once per inputs (autoPublishCause, auto-route.mjs takeUpInputs): one that comes back
// parked on the same head, base and pb build waits on the human.
export const autoPublishCause = (entry, build) => `auto-publish:${takeUpInputs(entry, build)}`;
// One the auto policy can never pass (a fix branch that publishing would force-push: gates.mjs autoPublishPasses) is the
// human's: taking it up would only park it back. Files resolved by hand that no review saw are a doubt the draft carries.
// context.unit: the unit's record; context.rewritten: why publishing it force-pushes, read from git (approval-carry.mjs
// rewrittenBranch), absent when it only adds commits.
export function autoPublishes(entry, ledger, context = {}) {
  if (isHeld(entry) || entry?.kind !== "publish" || !autoNowIn(context) || ledger?.stop || context.rewritten) return false;
  return !laterInstruction(entry, ledger, "G:publish") && !offeredFor(entry, autoPublishCause(entry, context.build));
}

// A parked publish held only by files resolved by hand in a base merge pb never reviewed is taken up for pb's review of
// them (unit-end.mjs mergeReviewTask), never left waiting on the human: under auto, or once the human picked the review at
// its G:publish question (ledger mergeReview). The review is a task in the unit's plan, so a unit with no plan waits as
// before; a fix branch publishing would force-push stays the human's. Once per inputs (mergeReviewCause).
export const mergeReviewCause = (entry, build) => `merge-review:${takeUpInputs(entry, build)}`;
const hasPlan = (unit) => typeof unit?.plan === "string" && unit.plan !== "";
export function reviewsMerge(entry, ledger, context = {}) {
  if (isHeld(entry) || entry?.kind !== "publish" || ledger?.stop) return false;
  if (!autoNowIn(context) && ledger?.mergeReview === undefined) return false;
  const unit = context.unit;
  if (!hasPlan(unit) || handResolved(unit) === null || context.rewritten) return false;
  return (ledger?.mergeReview !== undefined || !laterInstruction(entry, ledger, "G:publish")) && !offeredFor(entry, mergeReviewCause(entry, context.build));
}

// The human may pick the review at a parked unit's publish question when the files resolved by hand could be reviewed.
const reviewOffered = (entry, ledger, context) => !isHeld(entry) && !ledger?.stop && hasPlan(context.unit) && handResolved(context.unit) !== null && !context.rewritten;

// In auto mode pb answers a gate's question itself (gates.mjs askReason: G:type takes the classifier's type, a continue
// gate sets its decisions aside on the unit's questions), so a unit parked at one is taken up and the gate judged again
// under auto. Never G:publish (autoPublishes), a wait after the human's own answer (go-on), a withdrawn answer, a stop, or
// a unit pb set aside on a hold of its own (pb was stuck there: retryCause and settlesItself own it).
export const autoGateCause = (entry, gate, build) => `auto-gate:${gate}:${takeUpInputs(entry, build)}`;
export function autoAnswersGate(entry, ledger, context = {}) {
  const gate = ledger?.needsHuman?.gate;
  if (isHeld(entry) || entry?.kind !== "decision" || !autoNowIn(context) || ledger?.stop || entry.stopRecord || setAside(entry, context.refusal)) return false;
  if (typeof gate !== "string" || !gate.startsWith("G:") || gate === "G:publish" || ledger.needsHuman.wait !== undefined) return false;
  return !laterInstruction(entry, ledger, gate) && !offeredFor(entry, autoGateCause(entry, gate, context.build));
}

// Progress rule 4 (ARCHITECTURE.md): in auto mode a stuck unit opens as a draft carrying its doubt. A unit that cannot go
// on (a stop past its retries, a cap, a refusal no step gets past, a loop, a gate asking for something a draft can carry),
// with no retry cause left (auto-route.mjs retryCause), is pb's to settle, never the human's: pb unit switch keeps its
// green work, names the open part as a doubt the draft lists for review, and goes on. The human's one approval at the end
// reverses it. Outside auto (autoFor: the unit's own ledger, or the caller's verdict for the session) it waits, and so do
// the human's own stop or question and a unit that reaches main or releases (its Promotes: line). A unit stacked on one
// not published yet (context.waitsOn) is not settled: its publish is refused until that unit is out, which settles first.
// It is offered once per inputs (settleCause), so a settle that fails is never named again in a loop.
export const settleCause = (entry, build) => `settle:${takeUpInputs(entry, build)}`;
const stuckOn = (entry, ledger, refusal) => Boolean(ledger.needsHuman || ledger.stop || entry.stopRecord) || setAside(entry, refusal);
// A gate's question is the human's whenever the session has one (autoAnswersGate reads the session's verdict too), and so is
// their own stop, their own question, a later instruction of theirs at the gate, a unit that reaches main or releases, and
// a refusal of the step a settle ends at (pb publish) whose way through is a line only the human types (progress rule 3):
// settling would meet it again on the same inputs, so the unit waits on that line until the human answers.
const humansOnly = (entry, ledger, context) =>
  (ledger.stop ?? entry.stopRecord)?.code === HUMAN_STOPPED || (heldOnLine(entry, ledger, context.refusal) && context.refusal.verb === "publish") || (ledger.needsHuman ? !autoNowIn(context) || ledger.needsHuman.wait !== undefined || laterInstruction(entry, ledger, ledger.needsHuman.gate) : false) || (context.promotes ?? promotesToMain(unitsOf(context.planText)?.find(({ unit }) => unit === entry.unit)));
export function settlesItself(entry, ledger, context = {}) {
  // A hold the session set for the human (isHeld) is never pb's to settle.
  if (ledger === null || typeof ledger !== "object") return false;
  if (isHeld(entry) || entry?.kind !== "decision" || entry.goOn === true || entry.staleCleared !== undefined || !autoFor(ledger, context) || offeredFor(entry, settleCause(entry, context.build))) return false;
  // A unit with no green commit has nothing to publish: it stays parked with its doubt (context.unit: its parked unit.json).
  if (greenWorkAt(context.unit) === null || typeof context.waitsOn === "string" || !stuckOn(entry, ledger, context.refusal) || humansOnly(entry, ledger, context)) return false;
  // pb's other routes go first: a gate it answers itself, a retry that brings something new, a stop gone at HEAD.
  return !autoAnswersGate(entry, ledger, context) && retryCause(entry, ledger, context) === null && staleRoute(entry, context.stale) === null;
}

// The step that writes the settle's doubt on the unit (pb unit switch), and that doubt as the line the draft's body lists
// for review (draft-defects.mjs withDefectsForReview), so the draft names what it leaves open.
export const SETTLE_STEP = "pb unit switch";
export const settleDoubts = (unit) => (unit?.questions ?? []).filter((question) => question.step === SETTLE_STEP && typeof question.ambiguity === "string").map(({ ambiguity }) => ({ gist: ambiguity }));

// What a unit stacked on an unpublished root waits for, named for pb status and pb human parked list.
export const waitsOnRootWhy = (rootUnit) => `it stacks on "${rootUnit}", which is not published yet, so its publish would be refused: pb takes "${rootUnit}" up first, and this unit goes on once "${rootUnit}" is out`;
// The unpublished unit at the top of the local stack under entry, or null when it stacks on nothing unpublished. A parent
// that is open, or not parked, ends the walk: it is the root as far as pb can tell.
export function unpublishedRootOf(entry, entries) {
  let current = entry;
  const seen = new Set();
  while (current?.stackedOn?.local === true && typeof current.stackedOn.unit === "string" && !seen.has(current.stackedOn.unit)) {
    const name = current.stackedOn.unit;
    seen.add(name);
    const parent = entries.find((other) => other.unit === name);
    if (parent === undefined || parent.stackedOn?.local !== true) return name;
    current = parent;
  }
  return null;
}

// Why a unit is taken up once the unit it stacked on locally is published.
export const parentPublishedWhy = (parentUnit) => `"${parentUnit}", the unit it stacks on, is published now, so pb takes it up once to take that base in and go on, a hold of the session's included`;

// The commit a unit's green work ends at, what settling keeps: its newest ended task's head (a task ends only once pb task
// end took its checks), or null when no task ended, so there is no green work to publish.
export function greenWorkAt(unit) {
  const ended = [...(Array.isArray(unit?.tasks) ? unit.tasks : [])].reverse().find((task) => typeof task?.headSha === "string" && task.headSha !== "");
  return ended?.headSha ?? null;
}

// The open part a settled unit leaves, in one line: the refusal it was set aside on, else pb's own words for its hold.
export function openPartOf(entry, refusal) {
  const said = typeof refusal?.verb === "string" ? `pb ${refusal.verb} refused: ${oneLine(refusal.message)}` : oneLine(entry?.failure ?? entry?.why ?? "pb set it aside");
  return said.length > 300 ? `${said.slice(0, 299)}…` : said;
}

// A stop whose cause is gone at the unit's HEAD is pb's, never the human's (stale-stop.mjs): "stale-stop" once a check pb
// recorded there shows it gone (or pb already cleared it: entry.staleCleared), "recheck" while HEAD still needs a run to
// judge it, each offered once per HEAD; null when the stop still holds. stale: the judged stop (parked.mjs staleStopOf).
export function staleRoute(entry, stale) {
  if (entry?.kind !== "decision") return null;
  if (entry.staleCleared !== undefined) return "stale-stop";
  if (stale?.stale === true && !offeredFor(entry, staleCause(stale))) return "stale-stop";
  if (typeof stale?.recheck === "string" && !offeredFor(entry, recheckCause(stale))) return "recheck";
  return null;
}

// The route pb owns for a parked unit that waits on nobody, { route, why }, or null when it waits on the human (parkedWait
// then asks): exactly one of the two holds for every parked unit. context: parkedWait's, with { unit } the parked copy's
// unit.json and { parked } the names of the units parked now.
export function parkedRoute(entry, ledger, context = {}) {
  if (typeof context.parentPublished === "string") return routed("parent-published", parentPublishedWhy(context.parentPublished));
  const waitsOnRoot = typeof context.waitsOn === "string" ? routed("waits-on-root", waitsOnRootWhy(context.waitsOn)) : null;
  // A hold on a unit stacked on an unpublished one is no human question: no answer moves it before that unit is out, and
  // once it is, pb takes it up on its own (parent-published, above), the hold included.
  if (isHeld(entry)) return context.heldBase === true ? routed("held-base") : waitsOnRoot;
  if (entry?.kind === "publish") {
    const first = firstPendingTask(unitsOf(context.planText), entry.unit);
    const standing = publishStanding(entry, ledger, { answered: answeredQuestions(context.unit).length > 0, first });
    if (standing.needsWork) return routed("work");
    if (standing.approved) return routed("approved");
    // Under auto it would go out as a draft, and pb publish refuses it until the root is out: it waits on the root. With
    // a human it is asked for its approval as before, and goes out after its parent.
    if (waitsOnRoot !== null && autoFor(ledger, context)) return waitsOnRoot;
    if (reviewsMerge(entry, ledger, context)) return routed("merge-review");
    return autoPublishes(entry, ledger, context) ? routed("auto-publish") : null;
  }
  if (entry?.kind === "decision") {
    if (ledger?.needsHuman) return autoAnswersGate(entry, ledger, context) ? routed("auto-gate") : settlesItself(entry, ledger, context) ? routed("settle") : null;
    const found = retryCause(entry, ledger, context);
    if (found !== null) return routed(found.route);
    if (entry.goOn === true) return routed("go-on");
    const stale = staleRoute(entry, context.stale);
    if (stale !== null) return routed(stale);
    if (settlesItself(entry, ledger, context)) return routed("settle");
    if (answeredQuestions(context.unit).length > 0 && publishStanding(entry, ledger, { answered: true }).cause !== null) return routed("work");
    if (waitsOnRoot !== null && (ledger?.stop || entry.stopRecord || setAside(entry, context.refusal))) return waitsOnRoot;
    if (ledger?.stop || entry.stopRecord || setAside(entry, context.refusal)) return null;
    return routed("free");
  }
  if (entry?.kind === "human-task") {
    const standing = humanTaskStanding(entry, unitsOf(context.planText), context.parked ?? []);
    if (standing.ticked) return routed("ticked");
    if (standing.later.length === 0) return null;
    return routed("later", `it ${humanStepWaitWords(standing.later)}, so pb asks it once ${standing.later.length === 1 ? "that unit is" : "those units are"} done`);
  }
  return entry?.kind === "aside" ? routed("aside") : null;
}

// A G:type question the current rules answer on their own (a Mend whose type pb pins, a task that states its type), settled
// in the ledger: its type set, the question and any G:type record gone, so G:type judges again on that type and asks
// nobody. Null when nothing settles it or the run is past intake (live, 2026-12-17: a Mend parked at G:type before Mend
// types were pinned still asked the human).
export function settledTypeAsk(ledger, type) {
  if (typeof type !== "string" || ledger?.needsHuman?.gate !== "G:type") return null;
  const done = (ledger.stages ?? []).filter(({ status }) => status === "done" || status === "skipped").map(({ name }) => name);
  if (!done.every((name) => name === "intake") || ledger.stage?.status === "active") return null;
  const { "G:type": _asked, ...gates } = ledger.gates ?? {};
  return { ...ledger, taskType: type, gates, needsHuman: null };
}

const joined = (...parts) => parts.filter(Boolean).join("; ");

// The stage a stop names ("build test by test: the same tests still fail"), or the stage.
const stageOf = (stop) => /^([^:]+):/.exec(oneLine(stop.why))?.[1] ?? "the stage";

// A stopped run: what failed, where, its output and what was tried, with the choices that can change the outcome. Go on is
// offered only when it can (goOnHelps); typed guidance always, recommended when nothing else can help.
function stopAsk(base, entry, stop, { build }) {
  const evidence = stopEvidence(stop);
  const goOn = goOnHelps({ entry, stop, build });
  const stage = stageOf(stop);
  const typed = { label: "Type what should change", typed: true, does: `pb clears the stop and runs "${stage}" again with your words as its guidance, keeping every test that passes`, recommended: !goOn.recommended, why: goOn.recommended ? undefined : goOn.why };
  const choices = [...(goOn.helps ? [{ label: GO_ON_CHOICE, does: `pb clears the stop and runs "${stage}" again at the next task boundary, keeping every test that passes`, recommended: goOn.recommended, why: goOn.why }] : []), typed];
  const lead = `"${base.unit}" stopped at ${oneLine(stop.why ?? stop.reason ?? "its run")}.`;
  const futile = entry?.futile?.why ? `pb did not run it again: ${oneLine(entry.futile.why)}` : "";
  const asked = composeAsk({ lead, evidence: { ...evidence, tried: joined(evidence.tried, futile) }, choices, more: "Full runs: /pb-report." });
  return { ...asked, typed: { word: typedWord(null), does: typed.does } };
}

// A hold pb set on its own (a loop, a crash, a refusal) with its reruns spent: Go on would replay it, so the way on is
// the human's guidance; pb took it up again on its own already when its build changed.
function heldAsk(base, entry) {
  const why = oneLine(entry.failure ?? entry.why ?? "pb set it aside");
  const tried = `pb ran the stage until its tries made no progress (${STALL_AFTER} in a row) before it set the unit aside`;
  const typed = { label: "Type what should change", typed: true, does: "pb takes the unit up again with your words as its guidance", recommended: true, why: "the same step on the same pb did not move, so only your guidance can change it" };
  const asked = composeAsk({ lead: `pb set "${base.unit}" aside.`, evidence: { failed: [why], where: [], excerpt: "", tried }, choices: [typed] });
  return { ...asked, typed: { word: typedWord(null), does: typed.does } };
}

// A unit set aside on a refusal only the human's line clears: the refusal itself, the diff it is about, and its lines as
// the choices, each run for this unit when pb takes it up again.
function lineAsk(base, entry, refusal) {
  const typed = { label: "Type something else", typed: true, does: "pb keeps your words as guidance and takes the unit up again; the line stays unanswered, so pb may ask it again" };
  const evidence = { failed: [oneLine(refusal.message)], where: [], excerpt: "", diff: refusal.diff, tried: joined(`pb ${refusal.verb ?? "a verb"} refused, and only your line goes past it`) };
  const asked = composeAsk({ lead: `"${base.unit}" waits on a line only you type.`, evidence, choices: [...lineChoices(refusal).map(({ label, does }) => ({ label, does })), typed] });
  return { ...asked, typed: { word: typedWord(null), does: typed.does } };
}

// The waits ordered by how much work each answer unblocks: the plan units that depend on it, directly or through others,
// most first; the queue's order (oldest first) among equals, and with no plan to read.
export function byUnblocking(waits, planText = null) {
  let units = [];
  try {
    units = planText ? parsePlan(planText).units : [];
  } catch {
    units = [];
  }
  const blocked = (name) => units.filter(({ unit }) => unit !== name && dependencyChainOf(units, unit).some((dependency) => dependency.unit === name)).length;
  return waits.map((wait, at) => ({ wait, at, n: blocked(wait.unit) })).sort((a, b) => b.n - a.n || a.at - b.at).map(({ wait }) => wait);
}

// The pane's and band's line for the parked units waiting on the human, or null when none does.
export function parkedLine(waits) {
  if (!Array.isArray(waits) || waits.length === 0) return null;
  const each = waits.map(({ unit, what }) => `${unit} (${what})`).join(", ");
  return `${waits.length === 1 ? "1 parked unit waits" : `${waits.length} parked units wait`} for you: ${each}`;
}

// The dialog's header holds at most DIALOG_HEADER_MAX characters, and a longer one is cut (live, 2026-12-16: "Parked 1 of 2"
// showed as "Parked 1 of "). The place and the count always fit: "<label> 1 of 2", else "<label> 1/2", else "1/2".
export const DIALOG_HEADER_MAX = 12;
export function dialogHeader(label, at, total) {
  return [`${label} ${at} of ${total}`, `${label} ${at}/${total}`, `${at}/${total}`].find((header) => header.length <= DIALOG_HEADER_MAX) ?? `${at}/${total}`.slice(-DIALOG_HEADER_MAX);
}
