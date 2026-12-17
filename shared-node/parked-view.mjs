// What the pane, the band and /pb-questions show of the parked units that wait on the human, and the choices the human has
// for each. Pure, with no node: imports, so the mod can load it. The CLI's pb human parked records each choice.
import { ASK_LIMITS, bounded, composeAsk, goOnHelps, lineChoices, stopEvidence, withoutRecommended } from "./ask-evidence.mjs";
import { AUTO_RETRIES, STAGE_TRIES, retryLater, retryOnNewBase, retryOnNewBuild } from "./auto-route.mjs";
import { currentCommentWording } from "./pr-comment.mjs";
import { parkedPaths } from "./parked-paths.mjs";
import { unitOfBranch } from "./plan-text.mjs";
import { parsePlan } from "./plan.mjs";
import { dependencyChainOf } from "./stack.mjs";
import { typedRule } from "./typed-answer.mjs";

export const PUBLISH_CHOICE = "Publish";
export const KEEP_LOCAL_CHOICE = "Keep it local";
export const GO_ON_CHOICE = "Go on";

// The word pb human parked takes for a choice shown here; typed words for a unit waiting to publish are a rework.
export const CHOICE_WORDS = { [PUBLISH_CHOICE]: "publish", [KEEP_LOCAL_CHOICE]: "keep-local", [GO_ON_CHOICE]: "go-on" };

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// The human task's answer is theirs to do, not a pb word: they do it and tick its box in the plan.
export const TICK_ANSWER = "tick its box";

// How the ask names each answer: a choice's label, or the words the ask says it in.
export const ANSWER_NAMES = { publish: PUBLISH_CHOICE, "keep-local": KEEP_LOCAL_CHOICE, "go-on": GO_ON_CHOICE, rework: "type what should change" };

// The word pb human parked takes for a question's choice: its label in lower case, one word ("Go on" is go-on).
export const answerWord = (label) => String(label).trim().toLowerCase().replace(/\s+/g, "-");

// The word pb human parked takes for what the human picked in /pb-questions' dialog for a parked unit, or null when the
// reply is none of its choices (typed words, which for a unit waiting to publish are a rework).
export function replyWord(wait, reply) {
  if (!(wait?.options ?? []).includes(reply)) return null;
  const label = withoutRecommended(reply);
  return Object.hasOwn(CHOICE_WORDS, label) ? CHOICE_WORDS[label] : answerWord(label);
}

// The answers that apply to a parked unit: the pb human parked words, or TICK_ANSWER for a human task. Every parked unit has
// at least one. go-on applies to every unit that waits on no question of its own (a stop, a hold pb set, pb's own failure
// with or without retries left, a unit set aside): it clears the hold and puts the unit back in the queue. A question's
// choices are its labels as words (answerWord), so "Go on" at a wait after the human's stop is go-on there too.
// context: { refusal } the parked copy's kept refusal (run/human-wait.json), whose lines are the answers of a unit set
// aside on a line only the human types.
export function parkedAnswers(entry, ledger, context = {}) {
  if (entry?.kind === "publish" && ledger?.needsHuman?.gate === "G:publish") return ["publish", "keep-local", "rework"];
  if (entry?.kind === "decision" && ledger?.needsHuman) {
    const labels = (ledger.needsHuman.question?.options ?? []).map(({ label }) => label).filter((label) => typeof label === "string");
    const words = labels.length > 0 ? labels.map(answerWord) : ["approve", "redo", "stop"];
    const typed = typedWord(ledger.needsHuman);
    return words.includes(typed) ? words : [...words, typed];
  }
  if (entry?.kind === "human-task" && typeof entry.why === "string") return [TICK_ANSWER];
  const lines = heldOnLine(entry, ledger, context.refusal) ? lineChoices(context.refusal).map(({ word }) => word) : [];
  return [...lines, "go-on"];
}

// A unit pb set aside, with no stop and no question in its run, on a refusal whose way through is a line only the human
// types: the question is that line's, not Go on (live, 2026-12-16: a config accept hid behind "Go on").
const heldOnLine = (entry, ledger, refusal) => entry?.kind === "decision" && (entry.held === true || entry.selfFault === true) && !ledger?.stop && !ledger?.needsHuman && lineChoices(refusal).length > 0;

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
  const base = { id: entry?.id, unit: parkedUnitName(entry, context.planText), kind: entry?.kind };
  if (entry?.kind === "decision" && !ledger?.needsHuman && (retryLater(entry) || retryOnNewBuild(entry, ledger, context.build) || retryOnNewBase(entry, ledger, context.baseMove))) return null;
  if (entry?.kind === "publish" && ledger?.needsHuman?.gate === "G:publish") {
    const asked = parkedQuestionText(oneLine(currentCommentWording(ownLines(ledger.needsHuman.question?.question ?? entry.question?.question ?? ""))), entry, "G:publish");
    return { ...base, what: "its pull request waits for your approval", ask: `"${base.unit}" is ready and waits for your approval to publish it. ${asked}\n\nPick ${PUBLISH_CHOICE} or ${KEEP_LOCAL_CHOICE}, or type what should change first: pb reworks it, then asks again.`, options: [PUBLISH_CHOICE, KEEP_LOCAL_CHOICE], typed: PUBLISH_TYPED };
  }
  if (entry?.kind === "decision" && ledger?.needsHuman) {
    const options = (ledger.needsHuman.question?.options ?? []).map(({ label }) => label).filter((label) => typeof label === "string");
    return { ...base, what: `it waits for you at ${ledger.needsHuman.gate}`, ask: parkedQuestionText(`"${base.unit}" waits for you at ${ledger.needsHuman.gate}: ${oneLine(ledger.needsHuman.reason)}. ${oneLine(ledger.needsHuman.question?.question)}`, entry, ledger.needsHuman.gate), options, typed: typedAt(ledger.needsHuman) };
  }
  // The run's stop, or the one pb unit park recorded for a run parked once its stop was cleared (a stage failed, no rerun).
  const stopped = ledger?.stop ?? entry?.stopRecord;
  if (entry?.kind === "decision" && stopped && entry.goOn !== true) return { ...base, what: "its run stopped", ...stopAsk(base, entry, stopped, context) };
  // A hold pb set with no stop and no question in the run: a line only the human types, else a loop, a crash, a refusal.
  if (entry?.kind === "decision" && (entry.held === true || entry.selfFault === true) && entry.goOn !== true) {
    if (heldOnLine(entry, ledger, context.refusal)) return { ...base, what: "it waits on a line only you type", ...lineAsk(base, entry, context.refusal) };
    return { ...base, what: "pb set it aside", ...heldAsk(base, entry) };
  }
  if (entry?.kind === "human-task" && typeof entry.why === "string") return { ...base, what: entry.why, ask: `"${base.unit}" waits for you: ${entry.why}. Do it and tick its box in the plan; pb takes the unit up again at the next task boundary.`, options: [] };
  return null;
}

// What pb already did on its own before asking, for the ask's Tried line.
function retriesText(entry) {
  const n = entry?.autoRetries ?? 0;
  return n > 0 ? `pb took the unit up again ${n === 1 ? "once" : `${n} times`} on its own (of ${AUTO_RETRIES})` : "";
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
  const asked = composeAsk({ lead, evidence: { ...evidence, tried: joined(evidence.tried, futile, retriesText(entry)) }, choices, more: "Full runs: /pb-report." });
  return { ...asked, typed: { word: typedWord(null), does: typed.does } };
}

// A hold pb set on its own (a loop, a crash, a refusal) with its reruns spent: Go on would replay it, so the way on is
// the human's guidance; pb took it up again on its own already when its build changed.
function heldAsk(base, entry) {
  const why = oneLine(entry.failure ?? entry.why ?? "pb set it aside");
  const tried = joined(`pb ran the stage up to ${STAGE_TRIES} times before it set the unit aside`, retriesText(entry));
  const typed = { label: "Type what should change", typed: true, does: "pb takes the unit up again with your words as its guidance", recommended: true, why: "the same step on the same pb did not move, so only your guidance can change it" };
  const asked = composeAsk({ lead: `pb set "${base.unit}" aside.`, evidence: { failed: [why], where: [], excerpt: "", tried }, choices: [typed] });
  return { ...asked, typed: { word: typedWord(null), does: typed.does } };
}

// A unit set aside on a refusal only the human's line clears: the refusal itself, the diff it is about, and its lines as
// the choices, each run for this unit when pb takes it up again.
function lineAsk(base, entry, refusal) {
  const typed = { label: "Type something else", typed: true, does: "pb keeps your words as guidance and takes the unit up again; the line stays unanswered, so pb may ask it again" };
  const evidence = { failed: [bounded(refusal.message, ASK_LIMITS.excerpt)], where: [], excerpt: "", diff: refusal.diff, tried: joined(`pb ${refusal.verb ?? "a verb"} refused, and only your line goes past it`, retriesText(entry)) };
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
