// No new behaviour without a test, at the edge. Live, a document-template feature (2026-12-17): the build's 34 tests and
// 24 per-cycle reviews missed sections of the target mock, and the safety net's fixers then wrote the missing sections
// themselves, outside RED and GREEN: new behaviour with no failing test first. Every step that may write production code
// outside a cycle (a fix, a mend, the docs step, a config change, a refactor) is judged here on its own change, in code,
// before any test runs; what is new behaviour goes back to the build as a new test case (edge gaps), which writes its
// failing test first. The task's acceptance checks are judged here too, so a gap shows as failing acceptance during the
// build. Pure: pb reads the files and runs the commands.
import { addedLines } from "./final-checks.mjs";
import { isClosedCycle } from "./cycle-route.mjs";
import { plainName } from "./plain-names.mjs";
import { isTestPath } from "./related-tests.mjs";
import { claimWords, sameClaim } from "./lens-merge.mjs";
import { isStructureItem } from "./rework-items.mjs";

// The most new lines of code a change outside RED and GREEN may add with no failing test first. A fix of existing code,
// a guard or a call put right, takes a few; an extract or a move adds almost none, its lines moved. A missing section,
// a new branch of output, takes more: that is new behaviour, which only a RED then GREEN may write.
export const EDGE_NEW_LINES = 12;

// The steps judged here, each a change outside RED and GREEN that can reach production code.
const EDGE_STEPS = new Set(["fix", "mend", "docs", "config", "refactor-step"]);
const REFACTOR_CODE_ROLE = "refactor-code";

const CODE_FILE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|kts|scala|swift|cs|fs|c|cc|cpp|cxx|h|hh|hpp|m|mm|php|pl|pm|lua|ex|exs|erl|hs|ml|clj|cljs|dart|r|jl|sh|bash|zsh|vue|svelte|elm)$/i;
// A config file written in code (vite.config.ts, .eslintrc.cjs, settings.py): a config change may change it at will.
const CONFIG_NAME = /(?:^|[._-])(?:config|conf|settings|rc)(?:[._-]|$)|^\./i;
const COMMENT = /^(?:\/\/|\/\*|\*|#(?!include|import|define)|--|;|<!--|"""|''')/;
const IMPORT = /^(?:import\b|export\s+(?:\*|\{[^}]*\})\s+from\b|from\s+\S+\s+import\b|(?:const|let|var)\s+[\w{}\s,]+=\s*require\(|require\(|use\s|using\s|#include\b|package\s)/;

const baseName = (path) => path.split("/").at(-1);
const isCode = (path) => CODE_FILE.test(path) && !isTestPath(path);
// A line of brackets alone (a closing brace) holds no behaviour of its own.
const BRACKETS = /^[{}()[\];,]*$/;
const isBehaviourLine = (line) => !BRACKETS.test(line) && !COMMENT.test(line) && !IMPORT.test(line);

// ---------- what no line count takes: a reflow, a rename ----------
// Live (2026-12-26/27): a formatter's reflow of one call, and a rename of one identifier across its 13 calls, were each
// refused as more new code than a fix takes. pb reads a change token by token: a line whose tokens all stand in the file
// as they stood (a call split over lines, other quotes, a trailing comma, a semicolon) or stand there under a renamed
// identifier is no line the change adds. Deterministic, with no parser: words, numbers, strings and single characters.
const TOKEN = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|[A-Za-z_$][\w$]*|\d[\w.]*|\S/g;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const CLOSER = new Set([")", "]", "}"]);
// The most token pairs pb compares for one file; past it the file is counted line by line, as before.
const MAX_TOKEN_PAIRS = 4_000_000;

// A file's tokens, each with the line it stands on. A string is kept by its text, whatever its quotes; a semicolon, and a
// comma right before a closing bracket, are a formatter's and kept out.
function tokensOf(text) {
  const out = [];
  const source = String(text ?? "");
  let line = 0;
  let at = 0;
  for (const match of source.matchAll(TOKEN)) {
    for (; at < match.index; at += 1) if (source[at] === "\n") line += 1;
    const word = match[0];
    const quoted = /^["'`]/.test(word) ? `"${word.slice(1, -1)}"` : word;
    if (word !== ";") out.push({ word: quoted, line });
  }
  return out.filter((token, i) => !(token.word === "," && CLOSER.has(out[i + 1]?.word)));
}

// The identifiers a change renames: each name it takes out everywhere it changed, matched to a name it brings in
// everywhere, used as often. Only a match no other name shares is a rename. Returns Map(old name, new name).
function renamesOf(files) {
  const counts = (side) => {
    const seen = new Map();
    for (const one of files) for (const { word } of tokensOf(one[side])) if (IDENTIFIER.test(word)) seen.set(word, (seen.get(word) ?? 0) + 1);
    return seen;
  };
  const before = counts("before");
  const after = counts("after");
  const byCount = (from, to) => {
    const out = new Map();
    for (const [name, count] of from) if (!to.has(name)) out.set(count, [...(out.get(count) ?? []), name]);
    return out;
  };
  const gone = byCount(before, after);
  const fresh = byCount(after, before);
  const renames = new Map();
  for (const [count, names] of gone) if (names.length === 1 && fresh.get(count)?.length === 1) renames.set(names[0], fresh.get(count)[0]);
  return renames;
}

// The lines of the new side that hold a token the old side does not (a longest common subsequence of the tokens, the
// old side's renamed identifiers read as their new names). Null when the file is too large to compare.
function unmatchedLines(before, after, renames) {
  const left = tokensOf(before).map((token) => ({ ...token, word: renames.get(token.word) ?? token.word }));
  const right = tokensOf(after);
  let start = 0;
  while (start < left.length && start < right.length && left[start].word === right[start].word) start += 1;
  let end = 0;
  while (end < left.length - start && end < right.length - start && left[left.length - 1 - end].word === right[right.length - 1 - end].word) end += 1;
  const a = left.slice(start, left.length - end);
  const b = right.slice(start, right.length - end);
  if (a.length * b.length > MAX_TOKEN_PAIRS) return null;
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) table[i * width + j] = a[i].word === b[j].word ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
  }
  const added = new Set();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i].word === b[j].word) {
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i += 1;
    else added.add(b[j++].line);
  }
  for (; j < b.length; j += 1) added.add(b[j].line);
  return added;
}

// The lines the change adds to a file, past a reflow and a rename: those addedLines gives that hold a token the file did
// not hold before.
function changedLinesOf({ before, after }, renames) {
  const listed = addedLines(before ?? "", after ?? "");
  if (before == null || after == null) return listed;
  const added = unmatchedLines(before, after, renames);
  if (added === null) return listed;
  const kept = new Map();
  for (const line of listed) kept.set(line, (kept.get(line) ?? 0) + 1);
  const text = String(after).split("\n");
  const out = [];
  for (const at of [...added].sort((x, y) => x - y)) {
    const left = kept.get(text[at]) ?? 0;
    if (left === 0) continue;
    kept.set(text[at], left - 1);
    out.push(text[at]);
  }
  return out;
}

// The lines a change takes out of a file, each as often as it takes it out.
const removedLines = ({ before, after }) => addedLines(after ?? "", before ?? "");

// A line as a move is matched by: trimmed, past a closing brace and an else before it (an if made an else if), and past
// an export word (a function moved to a module of its own and exported there).
const moveKey = (line) => line.trim().replace(/^\}\s*/, "").replace(/^else\s+(?=if\b)/, "").replace(/^(?:export\s+(?:default\s+)?|pub\s+)/, "");

// The code a change adds, each line with its raw text: what newCodeLines returns, and what the structural signs read.
function addedCode(files, skip) {
  const renames = renamesOf(files.filter(({ path }) => isCode(path)));
  const moved = new Map();
  for (const one of files) for (const line of removedLines(one)) moved.set(moveKey(line), (moved.get(moveKey(line)) ?? 0) + 1);
  const out = [];
  for (const one of files) {
    const { path } = one;
    if (!isCode(path) || skip(path)) continue;
    for (const raw of changedLinesOf(one, renames)) {
      const line = raw.trim();
      if (!isBehaviourLine(line)) continue;
      const left = moved.get(moveKey(raw)) ?? 0;
      if (left > 0) moved.set(moveKey(raw), left - 1);
      else out.push({ path, line, raw });
    }
  }
  return out;
}

// The code a change adds: each line added to a code file, not a test, that is not blank, brackets alone,
// a comment or an import, and not one the change took out elsewhere (a moved line is no new code). files: [{ path, before, after }], before
// null for a new file, after null for a deleted one. Returns [{ path, line }], each line trimmed.
export const newCodeLines = (files, { skip = () => false } = {}) => addedCode(files, skip).map(({ path, line }) => ({ path, line }));

// ---------- structural signs of new behaviour: the line count is no proof ----------

// A declaration that others may call: an exported JS/TS function, class or function-valued const, a CommonJS export, a
// public top-level Python def or class (unindented, no leading underscore), an exported Go func, a pub Rust fn.
const EXPORTED = [
  /^export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
  /^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/,
  /^export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/,
  /^pub\s+(?:async\s+)?fn\s+([A-Za-z_]\w*)/,
  /^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)\s*\(/,
];
const PY_PUBLIC = /^(?:async\s+)?(?:def|class)\s+([A-Za-z]\w*)\s*[(:]/;
// Any declaration of a name, exported or not: a name declared before the change, or taken out by it, is no new function.
const DECLARED = /\b(?:function\s*\*?|def|class|fn|func(?:\s*\([^)]*\))?|const|let|var)\s+([A-Za-z_$][\w$]*)|\bexports\.([A-Za-z_$][\w$]*)\s*=/g;
// A new arm of a dispatch: a case label, an else-if, an elif or elsif.
const BRANCH = /^(?:\}\s*)?(?:case\s+.+:|default\s*:|else\s+if\b|elif\b|elsif\b)/;

const declaredIn = (text) => [...String(text ?? "").matchAll(DECLARED)].map((match) => match[1] ?? match[2]);

function exportedName({ path, raw, line }) {
  if (/\.py$/i.test(path)) return /^\S/.test(raw) ? PY_PUBLIC.exec(line)?.[1] ?? null : null;
  for (const pattern of EXPORTED) {
    const name = pattern.exec(line)?.[1];
    if (name !== undefined) return name;
  }
  return null;
}

const SIGNS_SHOWN = 3;
const shownLine = (line) => (line.length <= 60 ? line : `${line.slice(0, 59)}…`);

// What in a change is new behaviour whatever its length: a new exported function (its name declared nowhere before, and
// not taken out elsewhere by the change), a new branch of a dispatch, a new code file holding new code. Each sign is a
// line the change adds that no line it took out matches (an extract moves code; an if made an else if keeps its arm).
export function structuralSigns(files, { skip = () => false } = {}) {
  const added = addedCode(files, skip);
  const known = new Set(files.flatMap(({ before, after }) => [...declaredIn(before), ...removedLines({ before, after }).flatMap(declaredIn)]));
  const signs = [];
  for (const one of added) {
    const name = exportedName(one);
    if (name !== null && !known.has(name)) signs.push(`a new exported function \`${name}\` in ${one.path}`);
    else if (BRANCH.test(one.line)) signs.push(`a new branch \`${shownLine(one.line.replace(/^\}\s*/, ""))}\` in ${one.path}`);
  }
  for (const { path, before } of files) if (before == null && added.some((one) => one.path === path)) signs.push(`a new file ${path}`);
  return signs;
}

const signsText = (signs) => `${signs.slice(0, SIGNS_SHOWN).join("; ")}${signs.length > SIGNS_SHOWN ? `; and ${signs.length - SIGNS_SHOWN} more` : ""}`;

// The steps the structural signs judge: a refactor's tests prove it changes no behaviour, so a refactor keeps the count.
const SIGN_STEPS = new Set(["fix", "mend", "config"]);

const filesText = (paths) => [...new Set(paths)].join(", ");

// A code file's lines a step changed, past its comments: what the docs step may not touch.
function changedCode(files) {
  return files.filter(({ path, before, after }) => isCode(path) && [...addedLines(before ?? "", after ?? ""), ...removedLines({ before, after })].some((line) => isBehaviourLine(line.trim())));
}

// A test file a code refactor changed past its imports: its tests then no longer prove the behaviour unchanged.
function changedTests(files) {
  return files.filter(({ path, before, after }) => isTestPath(path) && [...addedLines(before ?? "", after ?? ""), ...removedLines({ before, after })].some((line) => line.trim() !== "" && !IMPORT.test(line.trim())));
}

const HAND_BACK = "Change nothing for it: name each behaviour the code still lacks in new_behaviour in your return, and pb hands it to the build as a new test case, whose RED fails first and whose GREEN writes it. Fix only what is wrong in the code that is there";

// Why a step's change outside RED and GREEN is refused, or null: { kind, text }. kind is new-behaviour (more new code
// than a fix takes, with no failing test first), docs-code (the docs step changed code) or tests-changed (a code step of a
// refactoring task changed what its tests check: the task's whole claim is that its tests pass as they are). step: the checkpoint's step; role: the key's role; files: [{ path, before, after }];
// failingFirst: tests that failed before the change are its RED (a mend of a red suite), so it may write what they need.
export function edgeBehaviourProblem({ step, role = null, files, failingFirst = false }) {
  if (!EDGE_STEPS.has(step)) return null;
  if (step === "docs") {
    const code = changedCode(files);
    return code.length === 0 ? null : { kind: "docs-code", text: `the docs step changed code in ${filesText(code.map(({ path }) => path))}, and documentation changes no behaviour: change only docs and comments, and leave the code as it is. Nothing was committed` };
  }
  if (step === "refactor-step" && role === REFACTOR_CODE_ROLE) {
    const tests = changedTests(files);
    if (tests.length > 0) return { kind: "tests-changed", text: `a refactor of the code changed the tests in ${filesText(tests.map(({ path }) => path))} past their imports, and a refactor changes no behaviour: the tests must still pass as they are, which proves it. Leave the tests as they were (an import that follows a moved file may change), and refactor only the code. Nothing was committed` };
  }
  if (failingFirst) return null;
  const options = step === "config" ? { skip: (path) => CONFIG_NAME.test(baseName(path)) } : {};
  const added = newCodeLines(files, options);
  const signs = SIGN_STEPS.has(step) ? structuralSigns(files, options) : [];
  const many = added.length > EDGE_NEW_LINES;
  if (!many && signs.length === 0) return null;
  const what = [
    ...(many ? [`${added.length} new lines of code in ${filesText(added.map(({ path }) => path))}, more than the ${EDGE_NEW_LINES} a fix of existing code takes`] : []),
    ...(signs.length > 0 ? [`${signsText(signs)}, which is new behaviour however few its lines`] : []),
  ].join("; and ");
  return { kind: "new-behaviour", text: `the ${step} adds new behaviour with no failing test first: ${what}. New behaviour is written only by a RED then GREEN. ${HAND_BACK}. Nothing was committed` };
}

// The behaviour a return hands to the build: its new_behaviour strings, trimmed, the empty ones dropped.
export const newBehaviourOf = (artifact) => (Array.isArray(artifact?.new_behaviour) ? artifact.new_behaviour : []).filter((text) => typeof text === "string" && text.trim() !== "").map((text) => text.trim());

// ---------- a review converges ----------
// Live, build unit T8c (Task 121): the build wrote what one review round asked for, the next round asked to undo it, the
// one after for more on the same code, and the task stopped at try 25 after 522 agents. One rule: the build gets a gap
// only while it is a new subject and the build has a send-back left. Any other gap is the human's, a doubt at publish
// (keep the work, or ask for the gap in a new task); it never becomes a fix, and never holds the task's end.
// A gap is no new subject when every code file it names is one a gap handed to the build before it already named: it
// reworks what the build wrote for an earlier round, and may undo it.
export const GAPS_REWORK = "it reworks code the build already wrote for an earlier round of this review, so it may undo that work";
export const GAPS_SPENT = "the build's send-backs for this task are spent";
export const GAPS_NO_BUILD = "this task's route has no build to write its failing test first";

// The tests record with these gaps left to the human, each with why.
export const withGapsLeft = (tests, ids, why) => ({ ...tests, edgeGaps: gapsOf(tests).map((gap) => (ids.includes(gap.id) && gap.doubt === undefined ? { ...gap, doubt: why } : gap)) });

// A gap whose test pb cut because it needs an environment the run does not give (tests.cut[].blocked, env-guard.mjs) is
// left to the human the same way: a send-back would plant the same test again and meet the same missing environment.
// rows: the build's test rows, which say which test was written for which gap.
export const gapsBlocked = (why) => `its test needs an environment this run does not give: ${why}`;
export function withBlockedGapsLeft(tests, rows = []) {
  let next = tests;
  for (const { id, blocked } of Array.isArray(tests?.cut) ? tests.cut : []) {
    if (typeof blocked !== "string") continue;
    const ids = rows.filter(({ test_id: rowId }) => rowId === id).flatMap((row) => [row.test_case_id, row.scenario_id]).filter((one) => typeof one === "string");
    if (ids.length > 0) next = withGapsLeft(next, ids, gapsBlocked(blocked));
  }
  return next;
}

// A gap left to the human, as the question G:publish asks about it.
export const gapDoubtText = (gap) => `${gap.id}: ${gap.text} (${gapOrigin(gap)}). pb did not have it built: ${gap.doubt}. Keep the work as it is, or ask for this in a new task`;

// ---------- a gap with several parts is several gaps ----------
// Live (twice on one unit): a fix refused as new behaviour was kept as one gap in its own words ("share the constants,
// type the handler, and derive the amounts"), the build wrote one test for one part, and the gap counted as built: the
// other parts dropped silently. Each part is kept as a gap of its own, so each needs its own test. Deterministic, with no
// agent: the text splits at a semicolon, or at a comma whose next words start a new action (a word shaped like the
// first action's verb). A comma inside brackets, quotes or code never splits, and a list of things inside one action (the
// port, the store and the fake) stays in it. A split can be wrong, so each part keeps the whole it came from.
const JOINING = /^(?:and|then|also|plus)\s+/i;
// Words that start a list item, never an action.
const NOT_ACTIONS = new Set(`a an the this that these those its it their them his her our your my each every all both any some no not none one two three
with without from to into onto in on at by for of as or but so if when where while which who whose than then also plus only
null true false empty missing new old other same more less most least many much few several`.split(/\s+/));
const PAST_IRREGULAR = new Set(["made", "gave", "put", "set", "kept", "wrote", "took", "built", "sent", "split", "cut", "left", "ran", "got", "brought", "found", "held", "let", "met", "read"]);
const firstWord = (text) => text.trim().split(/\s+/)[0] ?? "";
const isPast = (word) => /ed$/i.test(word) || PAST_IRREGULAR.has(word.toLowerCase());

// Whether a chunk's first word can start an action in a list whose first action starts with lead: a plain word (no
// hyphen, digit or inner capital, so no code name or acronym) that starts no list item, in the lead's tense.
function startsAction(chunk, lead) {
  const word = firstWord(chunk);
  if (!/^[A-Za-z][a-z]+$/.test(word) || NOT_ACTIONS.has(word.toLowerCase())) return false;
  return !isPast(lead) || isPast(word);
}

// The text cut at each comma or semicolon outside brackets, quotes and code: [{ chunk, hard }], hard when a semicolon
// comes before the chunk.
function topLevelChunks(text) {
  const chunks = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  let hard = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === "`" || char === '"') quote = char;
    else if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && (char === ";" || (char === "," && text[i + 1] === " "))) {
      chunks.push({ chunk: text.slice(start, i), hard });
      hard = char === ";";
      start = i + 1;
    }
  }
  chunks.push({ chunk: text.slice(start), hard });
  return chunks;
}

// The parts of a behaviour text, each trimmed, its joining word and closing stop dropped. A text of one part comes back
// as it was, in a list of one.
export function behaviourParts(text) {
  const whole = String(text ?? "").trim();
  const chunks = topLevelChunks(whole);
  const lead = firstWord(whole);
  const parts = [];
  for (const { chunk, hard } of chunks) {
    const bare = chunk.trim().replace(JOINING, "");
    if (parts.length > 0 && !hard && !startsAction(bare, lead)) parts[parts.length - 1] += `,${chunk}`;
    else parts.push(parts.length === 0 ? chunk : bare);
  }
  if (parts.length < 2) return [whole];
  return parts.map((part) => part.trim().replace(/\.$/, "")).filter((part) => part !== "");
}

// The tests record with these gaps added, each text once: { id, text, from, part? }. from: { stage, attempt, key, step,
// files }. prefix names the ids: edge-<n> for behaviour a step handed back, each of its parts a gap of its own (part:
// { n, of, whole }), decision-<n> for behaviour a decision made in the middle of the task adds (task-decision.mjs), kept
// whole as the one answer it is (its "and a test for each" is no behaviour of its own), and acceptance-<n> for an
// acceptance check still failing, kept whole.
export function withEdgeGaps(tests, texts, from, prefix = "edge") {
  const gaps = gapsOf(tests);
  const known = new Set(gaps.map(({ text }) => text));
  const numbered = gaps.filter(({ id }) => String(id).startsWith(`${prefix}-`)).length;
  const handled = new Set(gaps.filter(({ handed }) => handed !== undefined).flatMap((gap) => gap.from?.files ?? []));
  const rework = Array.isArray(from?.files) && from.files.length > 0 && from.files.every((file) => handled.has(file));
  const added = [];
  for (const whole of texts) {
    const parts = prefix === "edge" ? behaviourParts(whole) : [whole];
    parts.forEach((text, i) => {
      if (known.has(text)) return;
      known.add(text);
      const part = parts.length > 1 ? { part: { n: i + 1, of: parts.length, whole } } : {};
      added.push({ id: `${prefix}-${numbered + added.length + 1}`, text, from, ...part, ...(rework ? { doubt: GAPS_REWORK } : {}) });
    });
  }
  return { ...tests, edgeGaps: [...gaps, ...added] };
}

const gapsOf = (tests) => (Array.isArray(tests?.edgeGaps) ? tests.edgeGaps : []);

// The tests record with the scenarios no test covers joined to the one list of behaviour with no test: what the build's
// coverage check left once its rounds stalled, and what the review found ({ scenario_id, test_case_id?, description }).
// Each is a gap under its test case's id (else its scenario's), which a test written for it builds, once.
// A gap that names a full-env test (full_env_test) keeps it as fullEnvTest, for withFullEnvCover; a gap already kept with
// none takes the one a later check names.
export function withUntestedGaps(tests, gaps, from) {
  const kept = gapsOf(tests);
  const named = new Map();
  const known = new Set(kept.map(({ id }) => id));
  const added = [];
  for (const gap of Array.isArray(gaps) ? gaps : []) {
    const id = gap?.test_case_id ?? gap?.scenario_id;
    if (typeof id !== "string" || id === "") continue;
    const fullEnv = isFullEnvTest(gap.full_env_test) ? { fullEnvTest: gap.full_env_test } : {};
    if (known.has(id)) {
      if (fullEnv.fullEnvTest !== undefined) named.set(id, fullEnv.fullEnvTest);
      continue;
    }
    known.add(id);
    added.push({ id, text: String(gap.description ?? ""), from, ...fullEnv });
  }
  if (added.length === 0 && named.size === 0) return tests;
  const updated = kept.map((gap) => (named.has(gap.id) && gap.fullEnvTest === undefined ? { ...gap, fullEnvTest: named.get(gap.id) } : gap));
  return { ...tests, edgeGaps: [...updated, ...added] };
}

// ---------- a case a full-env test covers ----------
// Live: task end sent a task back to the build for a case whose own note said a real full-env test (one that needs a dev
// database the single-test runs lack) already checks it. The final check that ran that test had passed, and the build
// could never run it, so the send-back could not be met. A coverage gap may name that test and the final check that ran
// it (full_env_test): the case is built by it once that check's newest result passed, and is the human's (a doubt at
// publish) when it did not. Never a send-back: no build can run that test.
const isFullEnvTest = (named) => ["test_file", "test_function", "final_check"].every((field) => typeof named?.[field] === "string" && named[field].trim() !== "");
const fullEnvName = ({ test_file: file, test_function: name }) => `${file}::${name}`;
const RESULT_WORDS = { fail: "failed", "not run": "did not run" };

// The tests record with each open gap that names a full-env test settled by its final check: coveredBy when the check's
// newest result passed, else a doubt. finalChecks: the ledger's final check results (final-check-results.mjs), any order
// of age, the newest last.
export function withFullEnvCover(tests, finalChecks) {
  const newest = new Map((Array.isArray(finalChecks) ? finalChecks : []).map((one) => [one?.id, one]));
  const settled = gapsOf(tests).map((gap) => {
    if (gap.fullEnvTest === undefined || gap.coveredBy !== undefined || gap.doubt !== undefined) return gap;
    const named = gap.fullEnvTest;
    const result = newest.get(named.final_check)?.result;
    if (result === "pass") return { ...gap, coveredBy: `the full-env test ${fullEnvName(named)}, which final check ${named.final_check} ran: final check ${named.final_check} passed` };
    const state = result === undefined ? `no final check ${named.final_check} has a result in this task` : `final check ${named.final_check} ${RESULT_WORDS[result] ?? `ended ${result}`}`;
    return { ...gap, doubt: `it is covered only by the full-env test ${fullEnvName(named)}, which the build's single-test runs cannot run, and ${state}, so pb could not see it pass` };
  });
  return { ...tests, edgeGaps: settled };
}

// The full-env test a coverage gap stands for, or null. The coverage agent cannot be trusted to fill full_env_test (live:
// a gap's own words named the full-env test and the final check that ran it green, and task end sent the case back twice),
// so pb names it from the gap's words: exactly one test they name (a path, and a quoted name or a test_ word) that is in
// the tree (definedIn(file, name)), and exactly one final check they name (its id, or the id without its task's number)
// whose newest result passed. finalChecks: the ledger's final check results, the newest last. A gap that names one keeps it.
const QUOTED = /"([^"\n]+)"|'([^'\n]+)'|`([^`\n]+)`/g;
const TEST_WORD = /\b[Tt]est\w+\b/g;
const bareId = (id) => String(id).replace(/^\d+\./, "");
const namesId = (text, id) => id !== "" && new RegExp(`(?<![\\w.-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text);
export function namedFullEnvTest(gap, { finalChecks, definedIn }) {
  if (isFullEnvTest(gap?.full_env_test)) return gap.full_env_test;
  const text = String(gap?.description ?? "");
  const files = [...new Set(text.match(NAMED_FILE) ?? [])];
  const names = [...new Set([...[...text.matchAll(QUOTED)].map((match) => match[1] ?? match[2] ?? match[3]), ...(text.match(TEST_WORD) ?? [])])];
  const tests = files.flatMap((file) => names.filter((name) => definedIn(file, name)).map((name) => ({ test_file: file, test_function: name })));
  if (tests.length !== 1) return null;
  const newest = [...new Map((Array.isArray(finalChecks) ? finalChecks : []).map((one) => [one?.id, one])).values()];
  const named = newest.filter(({ id }) => typeof id === "string" && (namesId(text, id) || namesId(text, bareId(id))));
  if (named.length !== 1 || named[0].result !== "pass") return null;
  return { ...tests[0], final_check: named[0].id };
}

// A gap is built by a test written for it (a row whose test case or scenario is the gap's id, as the coverage report names
// it) that the cycle closed as pb status shows it (isClosedCycle): RED, then GREEN, or a pass at once, new test or
// existing (live, build unit T12d: a new test passed at once; live, 2026-12-18: the behaviours already had tests in the
// repo, which the row's RED names in already_covered), once pb's proof took each test, whatever it found
// (shared-node/mutation-proof.mjs: proven by a tiny mutation, or a doubt for publish). Never by a test the human cut,
// or by a test that only reads source text (textOnly(row): why, or null; sourceTextOnly).
// tests: the ledger's tests record; rows: the build's latest test rows; docs: the doc-config's in-repo docs. Returns each
// gap with built: the one rule pb status, the task's end and its record read.
const isProven = (record) => (record?.proof !== null && typeof record?.proof === "object") || typeof record?.doubt === "string";
const provenCover = (covered) => (covered?.guard === "existing" ? Array.isArray(covered.proofs) && covered.proofs.length > 0 && covered.proofs.every(isProven) : isProven(covered));

// ---------- docs are not behaviour ----------
// Live (2026-12-18): a markdown doc updated to describe the new behaviour was filed as an edge gap, which no unit test can
// cover. A gap whose files (the step's, and those its words name) are all docs is closed: the safety net's docs and claims
// checks review it.
export const DOCS_BY = "docs: checked by review";
const DOC_FILE = /\.(?:md|mdx|markdown|rst|adoc|asciidoc|txt|org)$/i;
const NAMED_FILE = /[\w./-]+\.\w+/g;
const isDoc = (path, docs) => DOC_FILE.test(path) || docs.includes(path);
function docsOnly(gap, docs) {
  const named = [...(Array.isArray(gap.from?.files) ? gap.from.files : []), ...(String(gap.text).match(NAMED_FILE) ?? []).filter((one) => CODE_FILE.test(one) || isDoc(one, docs))];
  return named.length > 0 && named.every((path) => isDoc(path, docs));
}

// ---------- one behaviour, one gap ----------
// Live (a safety-net run, before the one stall rule): the code lens's fix answered a finding, the done-conditions lens's
// saying of the same claim was left as is and became an edge gap, so the send-back rebuilt what was just fixed; and two
// edge gaps said one behaviour, so it would have been built twice. Cheap and deterministic, with no agent: a gap and a
// claim are one when their words are (claimWords and sameClaim, the rule that merges two lenses' findings), and, when both
// name files, they share one. Text with no words to tell it by is never one with anything.
const filesOfGap = (gap) => (Array.isArray(gap.from?.files) ? gap.from.files : []);
const fileOfFinding = (finding) => String(finding?.where ?? "").trim().split(/[:\s(]/)[0];
const gistWords = ({ title, claim }) => claimWords(typeof title === "string" && title.trim() !== "" ? title : String(claim ?? "").split(/(?<=[.!?])\s/)[0]);
const saysOne = (a, b) => a.size > 0 && b.size > 0 && sameClaim(a, b);
const sameGap = (a, b) => {
  const one = filesOfGap(a);
  const two = filesOfGap(b);
  return (one.length === 0 || two.length === 0 || one.some((file) => two.includes(file))) && saysOne(claimWords(a.text), claimWords(b.text));
};
const answeredBy = (gap, finding) => {
  const files = filesOfGap(gap);
  const file = fileOfFinding(finding);
  return (files.length === 0 || file === "" || files.includes(file)) && saysOne(claimWords(gap.text), gistWords(finding));
};
export const FIXED_BY = (id) => `fixed by the review's own fix of ${id}`;

// fixed: the review findings a kept fix answered ({ id, title, claim, where }): a gap making one's claim is built by that
// fix. A gap that repeats an earlier gap (duplicateOf) is built when that one is, and is never handed or sent back itself.
export function edgeGapStates({ tests, rows = [], textOnly = () => null, docs = [], fixed = [] }) {
  const cut = new Set((Array.isArray(tests?.cut) ? tests.cut : []).map(({ id }) => id));
  const perTest = tests?.perTest ?? {};
  const builds = (row) => {
    const record = perTest[row.test_id];
    const passedAtOnce = record?.covered?.done === true;
    return !cut.has(row.test_id) && isClosedCycle(record) && (!passedAtOnce || provenCover(record.covered)) && textOnly(row) === null;
  };
  const states = [];
  for (const gap of gapsOf(tests)) {
    const first = states.find((one) => one.duplicateOf === undefined && sameGap(one, gap));
    const answer = fixed.find((finding) => answeredBy(gap, finding));
    if (first !== undefined) states.push({ ...gap, built: first.built, ...(first.by === undefined ? {} : { by: first.by }), duplicateOf: first.id });
    else if (typeof gap.coveredBy === "string") states.push({ ...gap, built: true, by: gap.coveredBy });
    else if (docsOnly(gap, docs)) states.push({ ...gap, built: true, by: DOCS_BY });
    else if (answer !== undefined) states.push({ ...gap, built: true, by: FIXED_BY(answer.id) });
    else {
      const built = rows.some((row) => (row.test_case_id === gap.id || row.scenario_id === gap.id) && builds(row));
      states.push({ ...gap, built, ...(!built && isStructureGap(gap) ? { route: REFACTOR_ROUTE } : {}) });
    }
  }
  return states;
}

// ---------- structure is the refactor route's ----------
// Live: a fix refused as new behaviour named structural work (duplicate tests removed, comments updated, cases run from
// one shared contract), each became a gap, and the safety net sent them back to the build three times: the build only adds
// tests, so it never made them. A gap whose words are structure (rework-items.mjs) is the refactor route's: it is never
// work for the build (unbuiltEdgeGaps leaves it out, so it is never handed or sent back), and the task's end hands it on
// as rework that runs on the refactor route (gates.mjs). An acceptance check's gap is never read as structure.
export const REFACTOR_ROUTE = "refactor";
const isStructureGap = (gap) => gap.from?.step !== "acceptance" && !String(gap.id).startsWith("acceptance-") && isStructureItem(gap.text);

// The gaps left to the refactor route: structure no test built, not left to the human and no repeat of another gap.
export const structureGaps = (facts) => edgeGapStates(facts).filter(({ route, doubt, duplicateOf }) => route === REFACTOR_ROUTE && doubt === undefined && duplicateOf === undefined);

// The code files among paths, tests left out: what a gap's behaviour may live in.
export const codeFilesOf = (paths) => [...new Set((Array.isArray(paths) ? paths : []).filter((path) => typeof path === "string" && isCode(path)))];

// Every reader of edge gaps (the stop, the hand-off to the build, task end, status, pane and report) reads them from
// edgeGapStates, so none calls a gap open that another calls built (live, #258: a docs gap shown built, stopped on as open).
// A gap left to the human (doubt), one that repeats an earlier gap (duplicateOf), or one the refactor route does (route),
// is no work for the build.
export const unbuiltEdgeGaps = (facts) => edgeGapStates(facts).filter(({ built, doubt, duplicateOf, route }) => !built && doubt === undefined && duplicateOf === undefined && route === undefined).map(({ built: _built, ...gap }) => gap);

// The unbuilt gaps no build pass was handed yet.
export const pendingEdgeGaps = (facts) => unbuiltEdgeGaps(facts).filter((gap) => gap.handed === undefined);

// What a build attempt's finish hands its placeholders step: each unbuilt gap not handed at this attempt yet (one never
// handed, or one an earlier attempt left unbuilt). Once per attempt: a gap handed here and still unbuilt waits for the
// task's end, whose send-back to the build is capped.
export const edgeGapsToHand = ({ stage, ...facts }) => unbuiltEdgeGaps(facts).filter(({ handed }) => !(handed?.stage === stage.name && handed.attempt === stage.attempt));

// The gaps handed to the build at this stage attempt, still not built, that no test row names (by test_case_id or
// scenario_id). Live (2026-12-18): handed 9 gaps, the placeholders step decided each "is already tested" and wrote none,
// and the task looped back to the safety net until it stopped. Each handed gap gets a test case of its own, whose RED
// writes a test or names the existing ones.
export function gapsWithNoTestCase({ stage, ...facts }) {
  const named = new Set((facts.rows ?? []).flatMap((row) => [row.test_case_id, row.scenario_id]));
  return unbuiltEdgeGaps(facts).filter(({ id, handed }) => handed?.stage === stage.name && handed.attempt === stage.attempt && !named.has(id));
}

export const noTestCaseText = (gaps) => `the build was handed ${gaps.length === 1 ? "this behaviour" : "these behaviours"} with no test written for ${gaps.length === 1 ? "it" : "them"}, and the test list has no test case for ${gaps.map(({ id, text }) => `${id} (${text})`).join("; ")}. Each needs a test case of its own: add a row whose test_case_id and scenario_id are the gap's id, and a placeholder for it. If existing tests already check it, its RED names them in already_covered; either way the test must fail under its RED's mutation. Nothing was committed`;

// The tests record with these gaps marked handed at this stage attempt, each counting how many times it was handed.
export const withGapsHanded = (tests, ids, { name, attempt }) => ({
  ...tests,
  edgeGaps: gapsOf(tests).map((gap) => (ids.includes(gap.id) ? { ...gap, handed: { stage: name, attempt, times: (gap.handed?.times ?? (gap.handed === undefined ? 0 : 1)) + 1 } } : gap)),
});

const STEP_WORDS = { fix: "fix", mend: "mend", "refactor-step": "refactor step", config: "config change", docs: "docs step", acceptance: "acceptance check" };

// Where a gap came from, in plain words: the stage and step that handed it back, and at which attempt.
export function gapOrigin({ from = {}, refused }) {
  const stage = plainName(from.stage) ?? from.stage ?? "an unknown stage";
  if (from.step === "decision") return `from a decision made during the ${stage}${Number.isInteger(from.attempt) ? ` at attempt ${from.attempt}` : ""}`;
  const step = STEP_WORDS[from.step] ?? from.step ?? "step";
  return `from the ${stage}'s ${step}${Number.isInteger(from.attempt) ? ` at attempt ${from.attempt}` : ""}${refused === true ? ", refused as new behaviour with no failing test first" : ""}`;
}

// ---------- a test that only greps the source is no cover for a gap ----------
// Live, build unit T8c (Task 121): the build's "edge tests" read the source files and matched the gap's words in them, so
// each went RED (the words were missing), then GREEN (the words were written), and the behaviour was never run. Such a
// test is told by structural signs in its body: it reads a file's text, matches words in it, and calls nothing else.

// Reading a file's text: readFileSync, readFile, Path.read_text, open() or .read().
const READS_FILE = /\b(?:readFileSync|readFile|read_text|read_bytes|open)\s*\(|\.read\s*\(\s*\)/;
// Matching words in text: a string's includes, match or search, a regex test, an assert or expect that matches, Python's
// `in` inside an assert, or re.search.
const MATCHES_TEXT = /\.(?:includes|match|matchAll|search|indexOf|lastIndexOf|startsWith|endsWith|count|test|find)\s*\(|\b(?:toMatch|toContain|assertIn|assertNotIn|assertRegex|assertNotRegex|doesNotMatch)\b|\bassert\.match\b|\bassert\b[^\n]*\s(?:not\s+)?in\s/;
// The calls a text test makes besides the read and the match: paths, string and list helpers, asserts, the test's own
// frame. Any other call runs code of the project (a function, a command, a spawned CLI) and makes it a behaviour test.
const TEXT_TEST_CALLS = new Set([
  "readFileSync", "readFile", "read_text", "read_bytes", "read", "open", "join", "resolve", "dirname", "basename", "fileURLToPath", "URL", "Path",
  "String", "Number", "Boolean", "Array", "Object", "RegExp", "JSON", "parse", "stringify", "loads", "load", "compile",
  "includes", "match", "matchAll", "search", "indexOf", "lastIndexOf", "startsWith", "endsWith", "count", "test", "find", "findall", "fullmatch", "escape",
  "split", "splitlines", "trim", "trimEnd", "trimStart", "strip", "lower", "upper", "toLowerCase", "toUpperCase", "slice", "replace", "replaceAll", "sub",
  "filter", "map", "some", "every", "findIndex", "forEach", "reduce", "flatMap", "keys", "values", "entries", "from", "toString", "at", "len", "str", "list", "set", "sorted", "any", "all",
  "assert", "ok", "equal", "strictEqual", "deepEqual", "deepStrictEqual", "notEqual", "notStrictEqual", "doesNotMatch", "fail", "expect", "toBe", "toEqual", "toMatch", "toContain", "toBeTruthy", "toBeFalsy", "toHaveLength",
  "assertEqual", "assertTrue", "assertFalse", "assertIn", "assertNotIn", "assertRegex", "assertNotRegex", "it", "describe",
  "if", "for", "while", "switch", "catch", "function", "return", "typeof", "await", "async", "with", "not", "and", "or", "in", "elif", "print",
]);
// String literals, regex literals and comments, taken out so the words in them are not read as calls.
const STRINGS = /(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g;
const REGEXES = /(?<=[(,=:]\s*)\/(?:\\.|\[[^\]\n]*\]|[^/\n\\[])+\/[a-z]*/g;
const COMMENTS = /(?:\/\/|#).*$/gm;
const CALL = /(?<![\w$])(?<!\b(?:def|function|class)\s+)([A-Za-z_$][\w$]*)\s*\(/g;

// Why a test body is no cover for behaviour: it reads a file's text and only matches words in it, with no call into the
// behaviour. Null when it calls code of the project, or reads no file. Errs toward null: an unknown call counts as a call.
export function sourceTextOnly(body) {
  const code = String(body ?? "").replace(STRINGS, '""').replace(REGEXES, "/ /").replace(COMMENTS, "");
  if (!READS_FILE.test(code) || !MATCHES_TEXT.test(code)) return null;
  if ([...code.matchAll(CALL)].some(([, name]) => !TEXT_TEST_CALLS.has(name))) return null;
  return "reads a file's text and only matches words in it, with no call into the behaviour: it passes once the words are in the code, whether or not the behaviour works";
}

// A line that starts a test: test( or it( in JS, def test_ in Python, a function test in Go or Rust.
const TEST_START = /^\s*(?:(?:async\s+)?def\s+test|(?:test|it)(?:\.\w+)?\s*\(|(?:pub\s+)?(?:async\s+)?(?:fn|func|function)\s+[Tt]est)/;
const indentOf = (line) => line.length - line.trimStart().length;

// A test's body in its file: from the line that starts it (by its name) up to the next test at its depth or less, or the
// file's end. Null when no line names it.
export function testBodyOf(text, name) {
  const lines = String(text ?? "").split("\n");
  const named = new RegExp(`(?:^|\\W)${String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\W|$)`);
  let start = lines.findIndex((line) => TEST_START.test(line) && named.test(line));
  if (start === -1) start = lines.findIndex((line) => named.test(line));
  if (start === -1) return null;
  const depth = indentOf(lines[start]);
  const next = lines.findIndex((line, i) => i > start && TEST_START.test(line) && indentOf(line) <= depth);
  return lines.slice(start, next === -1 ? undefined : next).join("\n").trimEnd();
}

// What a part of a split gap tells the build: the whole it came from, and that each part is built on its own.
const partText = (part) => (part === undefined ? "" : ` It is part ${part.n} of ${part.of} of "${part.whole}": each part is a gap of its own, built only by a test written for it.`);

// The gaps as a coverage report, the shape the placeholders step reads as coverage_report: one gap per behaviour. Each
// gap's id is its scenario and test case, so the rows written for it name it, and pb can tell when it is built.
export function edgeGapsReport(gaps) {
  return {
    status: "incomplete",
    notes: "Behaviour the task needs that no test covers, found after the build (an acceptance check, a done condition, the review, a decision made during the task). Add a test case and a placeholder for each gap: its RED fails first, then its GREEN writes it. Give each new row the gap's own id as its test_case_id and scenario_id, so pb knows which gap it builds. Each test must call the code the behaviour runs in and check what it does: pb refuses a test that only reads source text and matches words in it. If existing tests already check a gap, its row's RED names them in already_covered instead. A test that passes at once, new or existing, is fine: it must fail under its RED's mutation, a tiny change to the code it tests that pb applies and puts back.",
    gaps: gaps.map(({ id, text, part }) => ({ scenario_id: id, test_case_id: id, description: `${text}. No test covers it yet: write a failing test for it first.${partText(part)}` })),
  };
}

// The task's acceptance checks still unmet at the build's end: each that fails now, unless it failed at the build's start
// too and the task does not name it (the project's own check, broken before the task). start, end: [{ command, passed,
// excerpt }]. Returns [{ command, text }].
export function acceptanceGaps({ start, end, task }) {
  const before = new Map((Array.isArray(start) ? start : []).map(({ command, passed }) => [command, passed]));
  const named = (command) => String(task ?? "").includes(command);
  return (Array.isArray(end) ? end : [])
    .filter(({ command, passed }) => !passed && !(before.get(command) === false && !named(command)))
    .map(({ command, excerpt }) => ({ command, text: `the acceptance check \`${command}\` fails${excerpt ? `: ${String(excerpt).trim().split("\n").slice(-5).join(" / ")}` : ""}` }));
}
