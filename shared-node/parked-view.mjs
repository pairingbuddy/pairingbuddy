// What the pane, the band and /pb-questions show of the parked units that wait on the human, and the choices the human has
// for each. Pure, with no node: imports, so the mod can load it. The CLI's pb human parked records each choice.
import { ASK_LIMITS, bounded, composeAsk, goOnHelps, lineChoices, stopEvidence, withoutRecommended } from "./ask-evidence.mjs";
import { AUTO_RETRIES, STAGE_TRIES, offeredFor, retryLater, retryOnNewBase, retryOnNewBuild } from "./auto-route.mjs";
import { currentCommentWording } from "./pr-comment.mjs";
import { parkedPaths } from "./parked-paths.mjs";
import { unitOfBranch } from "./plan-text.mjs";
import { parsePlan } from "./plan.mjs";
import { answeredQuestions } from "./questions.mjs";
import { dependencyChainOf } from "./stack.mjs";
import { typedRule } from "./typed-answer.mjs";

export const PUBLISH_CHOICE = "Publish";
export const KEEP_LOCAL_CHOICE = "Keep it local";
export const GO_ON_CHOICE = "Go on";

// The word pb human parked takes for a choice shown here; typed words for a unit waiting to publish are a rework.
export const CHOICE_WORDS = { [PUBLISH_CHOICE]: "publish", [KEEP_LOCAL_CHOICE]: "keep-local", [GO_ON_CHOICE]: "go-on" };

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// The human task's answer is theirs to do, then its pb human task done line, which ticks its box (parked.mjs).
export const TASK_DONE_ANSWER = "pb human task done";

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

// The answers that apply to a parked unit: the pb human parked words, or TASK_DONE_ANSWER for a human task. Every parked unit has
// at least one. go-on applies to every unit that waits on no question of its own (a stop, a hold pb set, pb's own failure
// with or without retries left, a unit set aside): it clears the hold and puts the unit back in the queue. A question's
// choices are its labels as words (answerWord), so "Go on" at a wait after the human's stop is go-on there too.
// context: { refusal } the parked copy's kept refusal (run/human-wait.json), whose lines are the answers of a unit set
// aside on a line only the human types.
export function parkedAnswers(entry, ledger, context = {}) {
  if (entry?.kind === "publish" && parkedRoute(entry, ledger, context) === null) return ["publish", "keep-local", "rework"];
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
  // A publish unit pb does not take up on its own waits for the human's approval, asked from its ledger's question or,
  // with none there, from the question its parked entry kept (live, 2026-12-17: two finished pull requests showed nowhere).
  if (entry?.kind === "publish") {
    const stored = ledger?.needsHuman?.gate === "G:publish" ? ledger.needsHuman.question?.question : undefined;
    const asked = parkedQuestionText(oneLine(currentCommentWording(ownLines(stored ?? entry.question?.question ?? ""))), entry, "G:publish");
    return { ...base, what: "its pull request waits for your approval", ask: `"${base.unit}" is ready and waits for your approval to publish it. ${asked}\n\nPick ${PUBLISH_CHOICE} or ${KEEP_LOCAL_CHOICE}, or type what should change first: pb reworks it, then asks again.`, options: [PUBLISH_CHOICE, KEEP_LOCAL_CHOICE], typed: PUBLISH_TYPED };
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
    return { ...base, what: why, ask: `"${base.unit}" waits for you: ${why}. Do it, then type its ${TASK_DONE_ANSWER} line; pb takes the unit up again at the next task boundary.`, options: [] };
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

// The units a [HUMAN] task's unit depends on, down its Depends on chain, that are not done: a task left in the plan, or
// parked (not merged). Until they are, its task is later, not the human's now (live, 2026-12-17: the last unit's "Create
// the release branch" asked while most units before it were unfinished).
export function unfinishedDependencies(units, name, parked = []) {
  if (!Array.isArray(units)) return [];
  return dependencyChainOf(units, name).filter((dependency) => pendingTasks(dependency).length > 0 || parked.includes(dependency.unit)).map(({ unit }) => unit);
}

// How a parked [HUMAN] task stands: ticked when the plan reads and its unit's next task is not a human one any more, later
// with the unfinished units it depends on, else waiting for the human.
export function humanTaskStanding(entry, units, parked = []) {
  if (Array.isArray(units) && firstPendingTask(units, entry?.unit)?.human !== true) return { waiting: false, ticked: true, later: [] };
  const later = unfinishedDependencies(units, entry?.unit, parked.filter((name) => name !== entry?.unit));
  return { waiting: later.length === 0, ticked: false, later };
}

// The route pb owns for a parked unit that waits on nobody, { route, why }, or null when it waits on the human (parkedWait
// then asks): exactly one of the two holds for every parked unit. context: parkedWait's, with { unit } the parked copy's
// unit.json and { parked } the names of the units parked now.
export function parkedRoute(entry, ledger, context = {}) {
  if (entry?.kind === "publish") {
    const first = firstPendingTask(unitsOf(context.planText), entry.unit);
    const standing = publishStanding(entry, ledger, { answered: answeredQuestions(context.unit).length > 0, first });
    if (standing.needsWork) return routed("work");
    return standing.approved ? routed("approved") : null;
  }
  if (entry?.kind === "decision") {
    if (ledger?.needsHuman) return null;
    if (retryLater(entry)) return routed("retry-later");
    if (retryOnNewBuild(entry, ledger, context.build)) return routed("new-build");
    if (retryOnNewBase(entry, ledger, context.baseMove)) return routed("new-base");
    if (entry.goOn === true) return routed("go-on");
    if (ledger?.stop || entry.stopRecord || setAside(entry, context.refusal)) return null;
    return routed("free");
  }
  if (entry?.kind === "human-task") {
    const standing = humanTaskStanding(entry, unitsOf(context.planText), context.parked ?? []);
    if (standing.ticked) return routed("ticked");
    if (standing.later.length === 0) return null;
    return routed("later", `it comes after ${standing.later.join(", ")}, not done yet, so pb asks it once ${standing.later.length === 1 ? "that unit is" : "those units are"} done`);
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
