// How far reworks born of a review go (ARCHITECTURE.md, Rework limits). A rework round is worth it while it fixes more than
// it costs; the severity of what is left sets how far to go; it is never unbounded, and hitting a limit never drops work:
// what is left becomes one follow-up unit in the plan, or doubts in the draft pull request. Every rule is deterministic and
// reads the unit's rework ledger (shared-node/rework-ledger.mjs): one entry per task end, each with what its review left as
// fingerprints and what that review sent onward. Pure, with no imports but pure modules.
import { STRUCTURE, workRoute } from "./auto-route.mjs";
import { claimWords, placeOfFinding, sameClaim } from "./lens-merge.mjs";
import { kindOf } from "./human-queue.mjs";
import { FINAL_CHECK_CRITERION, MAX_ROUNDS, flat, isHumanAnswer, isOrderedWork, reworkTitles, taskTitle } from "./questions.mjs";

const STYLE_ROUNDS = 1;
const MESSY_ROUNDS = 2;
const MESSY_ROUNDS_MANY = 3;
const MANY_MESSY = 10;
const WEIGHT = { serious: 5, messy: 2, style: 1 };
// "Clearly lower": a round's weighted total at most this share of the round before.
const CLEARLY_LOWER = 0.75;

const CLASSES = ["serious", "messy", "style"];
const listed = (value) => (Array.isArray(value) ? value : []);

// A finding's class: serious (correctness, security, data loss: high severity, a behaviour risk, or loss of work), messy
// (maintainability: medium) or style (low). A class the finding states wins.
export function findingClass(finding) {
  if (CLASSES.includes(finding?.class)) return finding.class;
  if (finding?.losesWork === true || finding?.loses_work === true || finding?.kind === "risk" || finding?.severity === "high") return "serious";
  return finding?.severity === "medium" ? "messy" : "style";
}

const gistOf = ({ title, claim, where }) => {
  const gist = typeof title === "string" && title.trim() !== "" ? title.trim() : String(claim ?? "").trim().split(/(?<=[.!?])\s/)[0];
  return typeof where === "string" && where.trim() !== "" ? `${gist} (${where.trim()})` : gist;
};

// A finding's fingerprint: its file and its claim's words (lens-merge.mjs claimWords), with its class and gist. Lines are
// left out: a rework moves them, and the same claim in the same file is the same finding however it is worded again.
// It keeps what its reviewer declared (ARCHITECTURE.md, Progress rules: meaning is declared, never guessed): the symbols
// it is about (symbols, which finding-standing.mjs looks for at HEAD) and that fixing it changes only structure
// (changes: "structure", which the refactor route does). Nothing declared is nothing kept: the safe route is taken.
export function findingPrint(finding) {
  const gist = gistOf(finding);
  const symbols = listed(finding?.symbols).filter((symbol) => typeof symbol === "string" && symbol.trim() !== "").map((symbol) => symbol.trim());
  const declared = { ...(symbols.length > 0 ? { symbols } : {}), ...(workRoute(finding) === "refactor" ? { changes: STRUCTURE } : {}) };
  return { file: placeOfFinding(finding)?.file ?? null, words: [...claimWords(String(finding?.title ?? "").trim() || gist)].sort(), class: findingClass(finding), gist, ...declared };
}

export const samePrint = (a, b) => a.file === b.file && sameClaim(new Set(a.words), new Set(b.words));
const holds = (list, print) => listed(list).some((other) => samePrint(other, print));

const isRound = (entry) => entry?.kind === "rework" || entry?.kind === "follow-up";
const count = (findings, cls) => listed(findings).filter((print) => print.class === cls).length;
const weighted = (findings) => listed(findings).reduce((sum, print) => sum + (WEIGHT[print.class] ?? 1), 0);
const agentsOf = (entries) => entries.reduce((sum, { agents }) => sum + (Number.isInteger(agents) && agents > 0 ? agents : 0), 0);
export const roundsOf = (entries) => listed(entries).filter(isRound).length;

// The one round past the limits a unit gets for the drafter defects its refuter confirmed (publishDefectDecision): granted
// once the ledger holds the publish weighing that sent it (confirmedRound), and never twice.
const confirmedRoundOf = (entries) => listed(entries).some((entry) => entry?.kind === "publish" && entry.confirmedRound === true);

// Whether adding more rounds goes past the ceiling: the rounds the ledger holds and those to add. The confirmed round makes
// room for itself, and for nothing after it.
export const ceilingReached = (entries, adding) => roundsOf(entries) + adding > MAX_ROUNDS + (confirmedRoundOf(entries) ? 1 : 0);

const CEILING = `${MAX_ROUNDS} rework rounds, the most a unit gets`;
const NO_PROGRESS = "the last round did not clearly improve on the one before (fewer serious findings, or a weighted total at least 25% lower): it only moved problems around";
const CLASS_LIMIT = "every finding left reached the limit for its class (serious: until a round leaves no fewer; messy: 2 rounds, 3 after a first review with more than 10; style: 1 round)";

// The rounds spent on a finding: each round given a finding with its fingerprint (the entry before it sent one on).
const spentOn = (all, print) => all.filter((entry, k) => k > 0 && isRound(entry) && holds(all[k - 1].sent, print)).length;

// Serious findings go on while every round given some left fewer than the entry before it.
const seriousGoOn = (all) => all.every((entry, k) => k === 0 || !isRound(entry) || count(all[k - 1].sent, "serious") === 0 || count(entry.findings, "serious") < count(all[k - 1].findings, "serious"));

// The first round given messy findings fixed at least half of them (or no round was given any yet).
function messyHalfFixed(all) {
  const k = all.findIndex((entry, i) => i > 0 && isRound(entry) && count(all[i - 1].sent, "messy") > 0);
  if (k === -1) return true;
  const sent = all[k - 1].sent.filter((print) => print.class === "messy");
  return 2 * sent.filter((print) => !holds(all[k].findings, print)).length >= sent.length;
}

function mayGoOn(all, print) {
  const spent = spentOn(all, print);
  if (print.class === "serious") return seriousGoOn(all);
  if (print.class === "messy") return spent < (count(all[0].findings, "messy") > MANY_MESSY ? MESSY_ROUNDS_MANY : MESSY_ROUNDS) && (spent !== 1 || messyHalfFixed(all));
  return spent < STYLE_ROUNDS;
}

// What the review of the task ending now leaves (current: { kind: build | rework | follow-up, agents, findings: prints })
// asks for, given the unit's ledger entries before it: { rework, left, end }. rework: the findings another round takes on;
// left: the rest; end: why rework ends here (rework empty), else null.
export function reworkDecision(entries, current) {
  const findings = listed(current?.findings);
  if (findings.length === 0) return { rework: [], left: [], end: null };
  const all = [...listed(entries), { ...current, findings }];
  const ended = (end) => ({ rework: [], left: findings, end });
  if (roundsOf(all) >= MAX_ROUNDS) return ended(CEILING);
  const build = agentsOf(all.filter((entry) => entry.kind === "build"));
  const spent = agentsOf(all.filter(isRound));
  if (build > 0 && spent >= build) return ended(`the reworks cost as much as the unit's build (${spent} of ${build} agents)`);
  const before = all.at(-2);
  if (isRound(current) && before !== undefined && !(count(findings, "serious") < count(before.findings, "serious") || weighted(findings) <= CLEARLY_LOWER * weighted(before.findings))) return ended(NO_PROGRESS);
  const rework = findings.filter((print) => mayGoOn(all, print));
  const left = findings.filter((print) => !rework.includes(print));
  return { rework, left, end: rework.length === 0 ? CLASS_LIMIT : null };
}

const FOUND_AGAIN = "a rework already took it on, and the pull request drafter found it again: the round made no progress on it";
const PAST_CLASS = "past the rework limit for its class";
const PAST_LIMITS = "found by a draft after the rework limits were reached: an earlier draft's likely defects were already left for review";

const publishesOf = (entries) => listed(entries).filter((entry) => entry?.kind === "publish");
const leftBy = (entry) => listed(entry.findings).filter((print) => !holds(entry.sent, print));

// Whether an earlier publish weighing already left its defects at the limits: it sent none to a rework and left some.
// From then on every likely defect a draft names is left for review at once, so no draft is written again for one (live:
// past the limits each new draft named a new set, and each set held G:publish and asked for one more draft).
const pastLimits = (entries) => publishesOf(entries).some((entry) => listed(entry.sent).length === 0 && leftBy(entry).length > 0);

// Every likely defect the publish weighings left for the human's review so far, once each, in the order first found: what
// the draft's body lists for review. One sent to a rework is not, unless a later weighing left it.
export function defectsLeft(entries) {
  const all = [];
  for (const print of publishesOf(entries).flatMap(leftBy)) if (!holds(all, print)) all.push(print);
  return all;
}

// The code defects the pull request drafter found at publish (draft-defects.mjs), as prints, weighed by the same limits
// over the unit's ledger entries. Each publish that weighed defects is an entry of kind publish (findings: what it weighed,
// sent: what it sent to a rework), which is no round itself: the rework it sends is. Returns { known, rework, left }:
// known: those an earlier publish already left for the human's review (they are in the draft's notes), which hold nothing;
// rework: those another round takes on; left: the rest, each { print, reason }, for the human's review. A defect an
// earlier publish sent to a rework that the drafter finds again is left at once: an identical repeat makes no progress.
// Once an earlier publish left its defects at the limits (pastLimits), every fresh one is left at once too.
// A defect its refuter confirmed is no doubt (confirmed: those prints, each one a refuter attacked and did not knock down):
// when the limits would leave any, the confirmed ones, known ones among them, get one more round together instead, with
// confirmedRound: true for the ledger to mark it. Once per unit: after that round they are left as any other.
export function publishDefectDecision(entries, prints, { confirmed = [] } = {}) {
  const decided = limitsDecision(entries, prints);
  if (decided.rework.length > 0 || confirmedRoundOf(entries)) return decided;
  const isConfirmed = (print) => listed(confirmed).includes(print);
  const extra = [...decided.known, ...decided.left.map(({ print }) => print)].filter(isConfirmed);
  if (extra.length === 0) return decided;
  return { known: decided.known.filter((print) => !isConfirmed(print)), rework: extra, left: decided.left.filter(({ print }) => !isConfirmed(print)), confirmedRound: true };
}

function limitsDecision(entries, prints) {
  const publishes = publishesOf(entries);
  const known = listed(prints).filter((print) => publishes.some((entry) => holds(entry.findings, print) && !holds(entry.sent, print)));
  const fresh = listed(prints).filter((print) => !known.includes(print));
  if (pastLimits(entries)) return { known, rework: [], left: fresh.map((print) => ({ print, reason: PAST_LIMITS })) };
  const again = fresh.filter((print) => publishes.some((entry) => holds(entry.sent, print)));
  const weighed = fresh.filter((print) => !again.includes(print));
  const { rework, left, end } = reworkDecision(entries, { kind: "publish", agents: 0, findings: weighed });
  return { known, rework, left: [...again.map((print) => ({ print, reason: FOUND_AGAIN })), ...left.map((print) => ({ print, reason: end ?? PAST_CLASS }))] };
}

// The files a follow-up's carried findings name: each one's place, and the paths its gist names (a finding may point at
// several files). The safety net's fixer of a follow-up works only in them (pb snapshot followUpScope, Gap 15).
const PATH_IN_TEXT = /[\w@~+.-]*\/[\w@~+./-]*\.\w+/g;
export function scopeFiles(carried) {
  const named = listed(carried).flatMap((print) => [...(typeof print?.file === "string" && print.file !== "" ? [print.file] : []), ...(String(print?.gist ?? "").match(PATH_IN_TEXT) ?? [])]);
  return [...new Set(named)];
}

// A follow-up's scope is fixed to the findings it carries: a finding in a file they name (or with no file, which pb cannot
// tell) is in it; what else its review finds is kept apart, for the draft's notes.
export function inScope(findings, carried) {
  const files = new Set(scopeFiles(carried).map((file) => file.toLowerCase()));
  const kept = listed(findings).filter((print) => holds(carried, print) || print?.file === null || files.has(String(print?.file).toLowerCase()));
  return { kept, outside: listed(findings).filter((print) => !kept.includes(print)) };
}

// Where a follow-up goes in the plan: right after its unit (before the units that depend on it) while serious findings are
// left, else at the end of the plan.
export const followUpPlace = (findings) => (count(findings, "serious") > 0 ? "after" : "end");

export const followUpName = (unit) => `${unit} follow-up`;
const counted = (n) => `${n} ${n === 1 ? "finding" : "findings"}`;

// The follow-up as plan text: one unit under heading (the heading's marks, as "### " or "#### PR: "), stacked on dependsOn
// (the unit it follows, none for the plan base), holding tasks, the plan's markdown of the tasks it carries: by default one
// task whose scope is the carried findings, each with its class.
export const followUpUnitText = ({ unit, name, heading, dependsOn = unit, tasks, ...carried }) =>
  `${heading.trimEnd()} ${flat(name)}\n\n${dependsOn ? `Depends on: ${flat(dependsOn)}\n\n` : ""}${tasks ?? findingsTask({ unit, ...carried })}\n`;
function findingsTask({ unit, findings, reason }) {
  const title = `Follow-up of ${flat(unit)}: ${counted(findings.length)} left at the rework limit`;
  const body = [
    `**Goal:** Fix the findings ${flat(unit)}'s reworks left when they reached their limit (${flat(reason)}), and only those.`,
    `**The findings (the whole scope):**\n${findings.map(({ class: cls, gist, unclear }) => `- ${cls}: ${flat(gist)}${typeof unclear === "string" ? ` (${flat(unclear)})` : ""}`).join("\n")}`,
    "**Scope:** Only these findings. Anything else you notice goes in the pull request as a note, not into this task. A finding still left at the end of this task's reworks goes to the human's review as a doubt: a follow-up never opens another.",
    `**Acceptance criteria:**\n- Each finding above is fixed.\n- ${FINAL_CHECK_CRITERION}`,
  ].join("\n\n");
  return `- [ ] **${title}**\n\n${body.replace(/^(?=.)/gm, "  ")}`;
}

// The draft's notes: the follow-up a limit opened, what is left once a follow-up reaches its own, what a follow-up noticed
// outside its scope (questions.mjs ceilingNote: a rework the ceiling turned into a doubt). One line each.
export const followUpNote = ({ name, place, findings, reason }) => `Left at the rework limit (${reason}): ${counted(findings.length)} go to the follow-up ${name}, ${place === "after" ? "right after this unit in the plan" : "at the end of the plan"}: ${findings.map(({ gist }) => gist).join("; ")}`;
// A finding left at the limit that no longer stands at the unit's head (finding-standing.mjs): no follow-up carries it.
export const goneNote = (print, reason, why) => `Left at the rework limit (${reason}), but it no longer stands at the unit's head (${why}), so no follow-up carries it: ${print.gist}`;
export const leftNote = (print, reason) => `Left at the rework limit (${reason}), for your review: ${print.gist}`;
export const outsideNote = (print) => `Noticed by the follow-up outside its scope, not reworked: ${print.gist}`;

// ---------- which run is a rework round ----------

// What the task's review left, as the questions G:task-end set aside for it or its open notes: whether there are any. A
// question a later commit was found to have fixed left nothing.
const FIXED_LATER = /^Settled: a later commit changed the code/;
const leftReview = (unit, title) => {
  const name = taskTitle(title);
  return listed(unit.questions).some((q) => q.task === name && (q.gate === "G:task-end" || kindOf(q) === "note") && !FIXED_LATER.test(String(q.answer ?? "")));
};

// The human answered a question after `since` (an ISO time): the next task may be what they asked for.
const humanSpokeSince = (unit, since) => typeof since === "string" && listed(unit.questions).some((q) => isHumanAnswer(q) && typeof q.answeredAt === "string" && q.answeredAt > since);

// Whether the task opening now is a rework round. A plan's task is when a settled question names it as its rework, whoever
// settled it: the human's rework counts in the same ledger. A task with no plan (the session wrote it) is when the unit's
// last task left findings for review and the human said nothing since it ended.
export function openedFromReview(unit, { planTitle = "" } = {}) {
  if (typeof planTitle === "string" && planTitle !== "") return listed(unit.questions).some((q) => q.settled === "rework" && (q.rework === planTitle || q.reworkAlso === planTitle));
  const last = listed(unit.tasks).at(-1);
  return last !== undefined && leftReview(unit, last.title) && !humanSpokeSince(unit, last.endedAt);
}

// The reworks settled whose task has not run yet: rounds the ceiling counts before they run.
export function pendingReworks(unit) {
  const done = new Set(listed(unit?.tasks).map(({ title }) => String(title ?? "").split("\n\n")[0]));
  // Two answers settled as one task (task-once.mjs) are one round.
  return new Set(listed(unit?.questions).filter(({ settled, rework }) => settled === "rework" && !done.has(rework)).map(({ rework }) => rework)).size;
}

// Whether the ceiling stops the task opening now (planTitle "" with no plan): a round of pb's own, never ordered work.
export const ceilingStops = (unit, entries, planTitle, title = planTitle) => openedFromReview(unit, { planTitle }) && !listed(unit.questions).some((q) => q.settled === "rework" && isOrderedWork(q) && reworkTitles(q).includes(title)) && ceilingReached(entries, 1);

// What pb run open says when it refuses a rework past the ceiling; publish: the command that opens the publish run.
export const ceilingRefusal = (publish) => `this task would be rework round ${MAX_ROUNDS + 1} of the unit, and ${MAX_ROUNDS} is the ceiling: what the reworks left is in the unit's notes for the human's review. Nothing was opened: open the publish run with ${publish}`;
