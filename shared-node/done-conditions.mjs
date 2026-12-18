// A plan task's stated done conditions, checked before its box is ticked. Live, plan task 132a (2026-12-17): its
// acceptance line "No `.py` file remains in the repo." was unmet, with 16 .py files still there, and pb ticked the task
// anyway. Every acceptance line of the task text (its Acceptance criteria, its Done when, an inline "Done when:") is a
// done condition. Each is judged met, unmet or left to the review, with its evidence; the ones a file list or a search
// settles are checked here, in code: a file or a glob that must be gone or there, a name nothing may import or link to,
// and a test count that must not fall (the suite's own shrink judgment, suite-shrink.mjs). Pure: pb reads the files.
import { matchesGlob } from "./glob-match.mjs";
import { BLOCKED } from "./stop-codes.mjs";

// How many files or lines a piece of evidence names before it says how many more.
const SHOWN = 10;

// ---------- the conditions ----------

const LABEL = /(?:^|\s)\*{0,2}(acceptance criteria|done when|definition of done|done conditions?)\*{0,2}\s*:\s*\*{0,2}\s*(.*)$/i;
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
const BLOCK_END = /^\s*(?:#|\*\*[^*]+:?\*\*)/;
const indentOf = (line) => /^\s*/.exec(line)[0].length;

// The task's done conditions, in order: each item under an Acceptance criteria or Done when label (a wrapped item joined
// into one line), and the text after an inline "Done when:".
export function doneConditionsOf(task) {
  const out = [];
  let block = null;
  for (const line of String(task ?? "").split("\n")) {
    const label = LABEL.exec(line);
    if (label !== null) {
      const rest = label[2].trim();
      if (rest !== "") out.push(rest);
      block = rest === "" ? { indent: -1, blank: false, last: -1 } : null;
      continue;
    }
    if (block === null) continue;
    if (line.trim() === "") {
      block.blank = true;
      continue;
    }
    const item = ITEM.exec(line);
    if (item !== null) {
      out.push(item[2].trim());
      Object.assign(block, { indent: item[1].length, blank: false, last: out.length - 1 });
      continue;
    }
    if (!BLOCK_END.test(line) && block.last !== -1 && !block.blank && indentOf(line) > block.indent) {
      out[block.last] = `${out[block.last]} ${line.trim()}`;
      continue;
    }
    block = null;
  }
  return out.filter(Boolean);
}

// ---------- what can be checked in code ----------

const ABBREVIATIONS = new Set(["e.g", "i.e", "etc"]);
const strip = (word) => word.replace(/^[`'"(\[]+/, "").replace(/[`'")\],:;!?]+$/, "").replace(/\.$/, "");

// A word that names files: an extension (.py), a path, a glob, or a file name (pyproject.toml).
function fileish(token) {
  if (token === "" || token.includes("://") || ABBREVIATIONS.has(token.toLowerCase())) return false;
  if (/^\.[A-Za-z0-9]+$/.test(token)) return true;
  if (/\s/.test(token)) return false;
  return token.includes("/") || token.includes("*") || /^[\w-]+(?:\.[\w-]+)*\.[A-Za-z0-9]{1,8}$/.test(token);
}

// The words of a text that name files, in order: the quoted ones when it quotes any, else its bare words. A glob with no
// extension and no folder (identify-*) may name anything, so it names files only when the text says "file".
function fileTokens(text) {
  const quoted = [...text.matchAll(/`([^`]+)`/g)].map(([, inner]) => inner.trim());
  const words = quoted.length > 0 ? quoted : text.split(/\s+/).map(strip);
  const saysFiles = /\bfiles?\b/i.test(text);
  return words.filter((word) => fileish(word) && (!word.includes("*") || /[./]/.test(word) || saysFiles));
}

// The globs a named thing covers: every file of an extension, a glob as it is, a path and whatever is under it.
function globsOf(token) {
  if (/^\.[A-Za-z0-9]+$/.test(token)) return [`**/*${token}`];
  if (token.includes("*")) return [token];
  const path = token.replace(/\/+$/, "");
  return [path, `${path}/**`];
}

const NEEDLE_VERBS = [
  [/^(?:imports?|requires?)$/i, "imports"],
  [/^links?\s+to$/i, "links to"],
  [/^(?:references?|mentions?|calls?)$/i, "mentions"],
];
const NO_TEXT = /\b(nothing|no\s+(\w+))\s+(imports?|requires?|links?\s+to|references?|mentions?|calls?)\s+(.+)$/i;
const DOC_NOUN = /^(?:docs?|documents?|documentation|readmes?|pages?)$/i;
const SUITE = /\btest count\b/i;
const NOT_FALLING = /\b(?:not|never|no)\b.*\b(?:fall|falls|drop|drops|decrease|decreases|shrink|shrinks|go down|goes down)\b/i;
const REMAINS = /\b(?:remains?|left|exists?|is there|are there)\b/i;
const REMOVED = /\b(?:is|are|gets?|been|be)\s+(?:removed|deleted|gone|dropped|retired)\b|\bno longer exists?\b|\bdo(?:es)? not exist\b/i;
const PRESENT = /\b(?:exists?|is added|are added|is created|are created)\b/i;
const NEGATION = /\b(?:no|not|never|nothing|none)\b/i;
const WITHIN = /\b(?:under|in|inside|within)\s+`?([^\s`]+)`?/gi;

// The check a condition takes in code, or null when only a review can judge it:
// { kind: "absent" | "present", globs, within? }, { kind: "no-text", what, needle, scope }, or { kind: "suite" }.
export function checkOf(condition) {
  const text = String(condition ?? "");
  if (SUITE.test(text) && NOT_FALLING.test(text)) return { kind: "suite" };
  const noText = NO_TEXT.exec(text);
  if (noText !== null) {
    const needle = fileTokens(noText[4])[0] ?? /`([^`]+)`/.exec(noText[4])?.[1];
    if (needle === undefined) return null;
    const what = NEEDLE_VERBS.find(([pattern]) => pattern.test(noText[3].replace(/\s+/g, " ")))[1];
    return { kind: "no-text", what, needle, scope: DOC_NOUN.test(noText[2] ?? "") ? "docs" : null };
  }
  if (/\bno\b/i.test(text) && REMAINS.test(text)) {
    const after = text.slice(/\bno\b/i.exec(text).index);
    const [target] = fileTokens(after.split(WITHIN)[0]);
    if (target === undefined) return null;
    const within = [...after.matchAll(WITHIN)].map(([, word]) => strip(word)).find((word) => fileish(word) && word !== target);
    return { kind: "absent", globs: globsOf(target), ...(within === undefined ? {} : { within: within.replace(/\/+$/, "") }) };
  }
  if (REMOVED.test(text)) {
    const tokens = fileTokens(text.slice(0, REMOVED.exec(text).index));
    return tokens.length === 0 ? null : { kind: "absent", globs: tokens.flatMap(globsOf) };
  }
  if (PRESENT.test(text) && !NEGATION.test(text)) {
    const tokens = fileTokens(text.slice(0, PRESENT.exec(text).index));
    return tokens.length === 0 ? null : { kind: "present", globs: tokens.flatMap(globsOf) };
  }
  return null;
}

// ---------- the judgment ----------

const covers = (glob, file) => (glob.includes("*") ? matchesGlob(glob, file) : file === glob);
const listed = (items) => items.slice(0, SHOWN).join(", ") + (items.length > SHOWN ? `, and ${items.length - SHOWN} more` : "");
const DOC_FILE = /\.(?:md|mdx|markdown|rst|txt|adoc)$/i;
const COMMENT = /^\s*(?:\/\/|\/\*|\*|#(?!include|import)|<!--)/;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matching(check, files) {
  return files.filter((file) => (check.within === undefined || file.startsWith(`${check.within}/`)) && check.globs.some((glob) => covers(glob, file)));
}

// The lines that still import, link to or mention the needle, as file:line.
function textHits({ what, needle, scope }, files, readText) {
  const importLine = new RegExp(`\\b(?:import|require|from)\\b.*${escaped(needle)}`);
  const hits = [];
  for (const file of files) {
    if (scope === "docs" && !DOC_FILE.test(file)) continue;
    const text = readText(file);
    if (typeof text !== "string" || !text.includes(needle)) continue;
    text.split("\n").forEach((line, i) => {
      if (!line.includes(needle)) return;
      if (what === "imports" && (COMMENT.test(line) || !importLine.test(line))) return;
      hits.push(`${file}:${i + 1}`);
    });
  }
  return hits;
}

const REVIEW_JUDGES = "pb cannot check it by itself: the review judges it against the diff and the tree";

function judged(check, { files, readText, suite }) {
  if (check === null) return { met: null, evidence: REVIEW_JUDGES };
  if (check.kind === "absent") {
    const left = matching(check, files);
    return left.length === 0 ? { met: true, evidence: `no file matches ${check.globs.join(" or ")}` } : { met: false, evidence: `${left.length} ${left.length === 1 ? "file still matches" : "files still match"}: ${listed(left)}` };
  }
  if (check.kind === "present") {
    const found = matching(check, files);
    return found.length > 0 ? { met: true, evidence: `found: ${listed(found)}` } : { met: false, evidence: `no file matches ${check.globs.join(" or ")}` };
  }
  if (check.kind === "no-text") {
    const hits = textHits(check, files, readText);
    return hits.length === 0 ? { met: true, evidence: `no ${check.scope === "docs" ? "doc" : "file"} ${check.what} ${check.needle}` } : { met: false, evidence: `${hits.length} ${hits.length === 1 ? "line still" : "lines still"} ${check.what === "imports" ? "import" : check.what === "links to" ? "link to" : "mention"} ${check.needle}: ${listed(hits)}` };
  }
  // The suite's own judgment of the full run on record against the task's baseline; none yet is the review's to judge.
  if (suite === null || suite === undefined) return { met: null, evidence: `no full suite run is on record to count; ${REVIEW_JUDGES}` };
  const shrink = Array.isArray(suite.shrink) ? suite.shrink : [];
  return shrink.length === 0 ? { met: true, evidence: "the full suite on record runs every test the baseline ran" } : { met: false, evidence: shrink.map(({ text }) => text).join("; ") };
}

// Each done condition of the task, judged: { condition, check, met (true, false, or null for the review), evidence }.
// facts: files (the repo's files as they stand), readText(file) (its text, or null), suite (the full record on record, or null).
export function judgedConditions(task, facts) {
  return doneConditionsOf(task).map((condition) => {
    const check = checkOf(condition);
    return { condition, check, ...judged(check, facts) };
  });
}

export const unmetConditions = (rows) => rows.filter(({ met }) => met === false);

// The unmet conditions in one text, each with its evidence, for a refusal or the build's mend.
export const unmetText = (rows) => `The task's done conditions are not met: ${rows.map(({ condition, evidence }) => `"${condition}" (${evidence})`).join("; ")}.`;

const timesWord = (n) => (n === 1 ? "once" : `${n} times`);

// The stop that sets the unit aside once the safety net's rerun left conditions unmet, or the route has none to send the
// run back to: each condition with its evidence, what was tried, and the choices. Never a bare refusal the session stops
// on with no record (the family of the T8c edge-gap stop, Task 121). sentBack: the end's send-backs to the safety net.
export function doneConditionsStop(rows, { sentBack = 0, hasNet = true } = {}) {
  const failing = rows.map(({ condition, evidence }) => `"${condition}" (${evidence})`);
  const tried = hasNet
    ? `the run was sent back to the safety-net review ${timesWord(sentBack)}, which checked them again and fixed what it could, and they are still unmet`
    : "this task's route has no safety-net review to send the run back to";
  return {
    code: BLOCKED,
    why: `the task's done conditions are not met: ${rows.map(({ condition }) => condition).join("; ")}`,
    detail: `The task cannot end, and its box stays unticked: its done conditions are not met. ${tried}.`,
    failing,
    tried,
    options: ["Tell the session what each condition needs (a change, a new test case, or that the task text is wrong). pb stage fail clears the stop, and pb task end sends the run back to the safety-net review once more. Do not try to fix pb from this session: report and wait."],
  };
}
