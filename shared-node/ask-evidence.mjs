// The one builder of the asks pb puts to the human about a stop or a hold: every ask carries its evidence (what failed,
// where, the output, what pb and the agents already tried), says what each choice actually does, marks the choice pb
// recommends with why whenever pb can tell, and never offers a choice that cannot change the outcome (live, 2026-12-16:
// "the same tests still fail" named no test and offered Go on, which replays the same failure). Every part shown is
// bounded with an ellipsis; the questions page shows it whole. Pure, with no imports but the stop codes, so the mod can
// load it.
import { ATTEMPT_CAP, BLOCKED, CHECK_RED, HUMAN_STOPPED, TESTS_NOT_BUILT } from "./stop-codes.mjs";

export const ASK_LIMITS = { tests: 5, where: 3, excerpt: 320, tried: 240, lead: 200, diffLines: 12, diffLine: 120 };
export const RECOMMENDED = " (recommended)";

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// text on one line, cut to max characters with an ellipsis.
export function bounded(text, max) {
  const line = oneLine(text);
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}

// items joined, the first max of them, with how many more were left out.
export const listBounded = (items, max) => (items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")}, … and ${items.length - max} more`);

export const withoutRecommended = (label) => String(label ?? "").endsWith(RECOMMENDED) ? String(label).slice(0, -RECOMMENDED.length) : String(label ?? "");

// ---------- the evidence of a stop ----------

// A source file and line a failure's output names; node's own frames and installed packages are not the code's.
const PLACE = /((?:\.{1,2}\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|cs|php|swift|scala|ex|exs)):(\d+)/g;
function placesIn(output) {
  const places = [];
  for (const [, file, line] of String(output ?? "").matchAll(PLACE)) {
    const path = file.replace(/^file:\/\/\/?/, "");
    if (path.includes("node_modules/") || path.startsWith("node:") || path.startsWith("internal/")) continue;
    const relative = path.replace(/^.*?\/(?=(?:tests?|src|lib|spec|app|pkg)\/)/, "");
    const place = `${relative}:${line}`;
    if (!places.includes(place)) places.push(place);
  }
  return places;
}

// The lines of a failure's output that say what went wrong: an assertion, an error, a failed test, a panic.
const TELLING = /assert|error|expected|fail|✖|traceback|panic|exception|!==|mismatch/i;
function excerptOf(output) {
  const lines = String(output ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== "" && !/^at\s/.test(line) && !/Its output:$/.test(line));
  const telling = lines.filter((line) => TELLING.test(line));
  return (telling.length > 0 ? telling : lines).slice(0, 3).join(" / ");
}

// The names a stop's detail ends on ("…: a, b, c.") or holds in brackets ("not built (a, b)"), for a stop written before
// pb kept them on their own (failing).
function namesInDetail(detail) {
  const text = oneLine(detail);
  const bracketed = /\(([^()]+)\)/.exec(text)?.[1];
  const ending = /:\s([^:]+)\.$/.exec(text)?.[1];
  const list = ending ?? bracketed;
  if (!list) return [];
  return list.split(/,\s*(?:and\s+)?/).map((name) => name.trim()).filter((name) => name !== "" && !/^\d+ more$/.test(name));
}

// What a stop says it tried, for a stop written before pb kept that on its own (tried): its detail up to the names.
const triedInDetail = (detail) => oneLine(detail).replace(/:\s[^:]+\.$/, ".").replace(/\s*\([^()]+\)/, "");

// stop: the ledger's stop record. Returns { failed: [what failed], where: [file:line], excerpt, tried }, each whole but
// the excerpt (bounded); the ask bounds the rest as it shows them.
export function stopEvidence(stop) {
  const listed = Array.isArray(stop?.failing) ? stop.failing.filter((name) => typeof name === "string" && name !== "") : [];
  const named = listed.length > 0 ? listed : namesInDetail(stop?.detail);
  const failed = named.length > 0 ? named : [oneLine(stop?.why ?? stop?.reason ?? "the run stopped")].filter(Boolean);
  const excerpt = bounded(excerptOf(stop?.output) || stop?.detail || "", ASK_LIMITS.excerpt);
  const tried = oneLine(stop?.tried ?? (stop?.detail ? triedInDetail(stop.detail) : "")) || oneLine(stop?.reason ?? "");
  return { failed, where: placesIn(stop?.output), excerpt, tried };
}

// ---------- which choices can help ----------

// The stops a rerun with nothing changed repeats: the same code and the same pb fail the same way.
const REPLAYS = new Set(["tests-red", TESTS_NOT_BUILT, BLOCKED, "step-failed", ATTEMPT_CAP, CHECK_RED]);

// Whether Go on can change the outcome, with why: pb changed since the unit stopped (entry.pbBuild, the build it stopped
// on, against build, the build now), or the stop is one a rerun can pass once its cause is fixed outside the run (a runner
// that did not start, a missing label). A stop a rerun repeats, on the same pb, cannot: offering it would replay the failure.
export function goOnHelps({ entry, stop, build }) {
  if (typeof entry?.pbBuild === "string" && typeof build === "string" && build !== entry.pbBuild) return { helps: true, why: `pb changed since it stopped (${entry.pbBuild.slice(0, 7)} → ${build.slice(0, 7)})`, recommended: true };
  // pb's own refusal with nothing that feeds the stage changed (shared-node/futile-rerun.mjs), recorded when it was parked.
  if (entry?.futile) return { helps: false, why: "pb's own check refused it and nothing that feeds the stage changed, so only your guidance can change the outcome" };
  if (stop && !REPLAYS.has(stop.code) && stop.code !== HUMAN_STOPPED && stop.code !== undefined) return { helps: true, why: "a rerun can pass once what it names is fixed", recommended: false };
  return { helps: false, why: "the same code on the same pb fails the same way, so only your guidance can change the outcome" };
}

// The lines that differ between two texts, each "-" (only in before) or "+" (only in after), in order: the longest common
// run of lines is kept out. For the small files an ask shows a change of (test-config.json).
export function lineDiff(before, after) {
  const a = String(before ?? "").split("\n");
  const b = String(after ?? "").split("\n");
  const common = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const lines = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) [i, j] = [i + 1, j + 1];
    else if (i < a.length && (j === b.length || common[i + 1][j] >= common[i][j + 1])) lines.push(`-${a[i++]}`);
    else lines.push(`+${b[j++]}`);
  }
  return lines.join("\n");
}

// ---------- a line only the human types ----------

// The pb human verbs pb runs for a parked unit when the human picks the line from /pb-questions, with how each is named.
// Any other line is no choice: pb runs only its own human verbs, and never one that cuts or skips a test.
const LINE_LABELS = [
  [/^accept$/, "Accept"],
  [/^approve-config$/, "Confirm"],
  [/^config apply\b/, "Apply"],
  [/^config refuse\b/, "Refuse"],
  [/^take-base$/, "Take the base in"],
  [/^leak allow\b/, "Allow the leak"],
  [/^allow-folder add\b/, "Allow the folder"],
  [/^approve\b/, "Approve"],
  [/^adopt\b/, "Adopt the run"],
];

const answerWord = (label) => String(label).trim().toLowerCase().replace(/\s+/g, "-");

// The choices a kept refusal's lines (shared-node/human-wait.mjs) offer: { label, word, argv, line, does }, argv the pb
// human verb's words after "human".
export function lineChoices(refusal) {
  const lines = Array.isArray(refusal?.lines) ? refusal.lines : [];
  return lines.flatMap((line) => {
    const words = /(?:^|\s|!)(?:\S*\/)?pb(?:\.mjs)?\s+human\s+(.+)$/.exec(String(line).trim())?.[1]?.trim();
    const label = words === undefined ? undefined : LINE_LABELS.find(([pattern]) => pattern.test(words))?.[1];
    if (label === undefined) return [];
    return [{ label, word: answerWord(label), argv: words.split(/\s+/), line, does: `pb runs pb human ${words} for this unit when it takes it up again, at the next task boundary` }];
  });
}

// ---------- the ask ----------

// choices: [{ label, does, recommended?, why?, typed? }]; a typed one is what words typed in the dialog's own free-text
// choice ("Type something") do, so it is listed but is no label of the dialog's.
function choicesText(choices) {
  return choices.map(({ label, does, recommended, why }) => `· ${label}${recommended ? RECOMMENDED : ""}: ${does}${recommended && why ? ` (${why})` : ""}`).join("\n");
}

// The ask about a stop or a hold: lead (what stopped), evidence ({ failed, where, excerpt, tried, diff? }), choices. Returns
// { ask, options, evidence, choices }: options are the dialog's labels, with RECOMMENDED on the one pb recommends.
export function composeAsk({ lead, evidence, choices, more = "" }) {
  const lines = [bounded(lead, ASK_LIMITS.lead * 2)];
  lines.push(`What failed: ${listBounded(evidence.failed.map((name) => bounded(name, ASK_LIMITS.lead)), ASK_LIMITS.tests)}`);
  if (evidence.where?.length > 0) lines.push(`Where: ${listBounded(evidence.where, ASK_LIMITS.where)}`);
  if (evidence.excerpt) lines.push(`Output: ${evidence.excerpt}`);
  if (evidence.diff) lines.push(`Diff:\n${diffBounded(evidence.diff)}`);
  if (evidence.tried) lines.push(`Tried: ${bounded(evidence.tried, ASK_LIMITS.tried)}`);
  if (more) lines.push(more);
  const ask = `${lines.join("\n")}\n\nYour choices:\n${choicesText(choices)}`;
  const options = choices.filter(({ typed }) => typed !== true).map(({ label, recommended }) => `${label}${recommended ? RECOMMENDED : ""}`);
  return { ask, options, evidence, choices };
}

function diffBounded(diff) {
  const lines = String(diff).split("\n").filter((line) => line.trim() !== "");
  const shown = lines.slice(0, ASK_LIMITS.diffLines).map((line) => (line.length <= ASK_LIMITS.diffLine ? line : `${line.slice(0, ASK_LIMITS.diffLine - 1)}…`));
  return [...shown, ...(lines.length > ASK_LIMITS.diffLines ? [`… and ${lines.length - ASK_LIMITS.diffLines} more lines`] : [])].join("\n");
}

// What an ask about a stop or a hold lacks, by name; none for an ask that is not about one (a gate's own question, a
// publish approval) or that has every part.
export function askProblems(wait) {
  if (wait?.evidence === undefined) return [];
  const problems = [];
  if (!(wait.evidence.failed?.length > 0)) problems.push("what failed");
  if (!oneLine(wait.evidence.tried)) problems.push("what was tried");
  for (const choice of wait.choices ?? []) if (!oneLine(choice.does)) problems.push(`what "${choice.label}" does`);
  if (/skip (the|this|that|a) test|skip it\b/i.test(wait.ask ?? "")) problems.push("no skipping a test");
  return problems;
}
