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
import { TESTS_NOT_BUILT } from "./stop-codes.mjs";

// The most new lines of code a change outside RED and GREEN may add with no failing test first. A fix of existing code,
// a guard or a call put right, takes a few; an extract or a move adds almost none, its lines moved. A missing section,
// a new branch of output, takes more: that is new behaviour, which only a RED then GREEN may write.
export const EDGE_NEW_LINES = 12;

// The steps judged here, each a change outside RED and GREEN that can reach production code.
const EDGE_STEPS = new Set(["fix", "mend", "docs", "config", "refactor", "refactor-step"]);
const REFACTOR_CODE_ROLE = "refactor-code";

const CODE_FILE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|kts|scala|swift|cs|fs|c|cc|cpp|cxx|h|hh|hpp|m|mm|php|pl|pm|lua|ex|exs|erl|hs|ml|clj|cljs|dart|r|jl|sh|bash|zsh|vue|svelte|elm)$/i;
// A config file written in code (vite.config.ts, .eslintrc.cjs, settings.py): a config change may change it at will.
const CONFIG_NAME = /(?:^|[._-])(?:config|conf|settings|rc)(?:[._-]|$)|^\./i;
const COMMENT = /^(?:\/\/|\/\*|\*|#(?!include|import|define)|--|;|<!--|"""|''')/;
const IMPORT = /^(?:import\b|export\s+(?:\*|\{[^}]*\})\s+from\b|from\s+\S+\s+import\b|(?:const|let|var)\s+[\w{}\s,]+=\s*require\(|require\(|use\s|using\s|#include\b|package\s)/;

const isOutside = (path, directory) => {
  const dir = String(directory).replace(/^\.\/+/, "").replace(/\/+$/, "");
  return dir === "" || dir === "." ? false : !(path === dir || path.startsWith(`${dir}/`));
};
const inTests = (path, testDirectories) => testDirectories.some((directory) => !isOutside(path, directory));
const baseName = (path) => path.split("/").at(-1);
const isCode = (path, testDirectories) => CODE_FILE.test(path) && !inTests(path, testDirectories);
// A line of brackets alone (a closing brace) holds no behaviour of its own.
const BRACKETS = /^[{}()[\];,]*$/;
const isBehaviourLine = (line) => !BRACKETS.test(line) && !COMMENT.test(line) && !IMPORT.test(line);

// The lines a change takes out of a file, each as often as it takes it out.
const removedLines = ({ before, after }) => addedLines(after ?? "", before ?? "");

// A line as a move is matched by: trimmed, past a closing brace and an else before it (an if made an else if), and past
// an export word (a function moved to a module of its own and exported there).
const moveKey = (line) => line.trim().replace(/^\}\s*/, "").replace(/^else\s+(?=if\b)/, "").replace(/^(?:export\s+(?:default\s+)?|pub\s+)/, "");

// The code a change adds, each line with its raw text: what newCodeLines returns, and what the structural signs read.
function addedCode(files, testDirectories, skip) {
  const moved = new Map();
  for (const one of files) for (const line of removedLines(one)) moved.set(moveKey(line), (moved.get(moveKey(line)) ?? 0) + 1);
  const out = [];
  for (const { path, before, after } of files) {
    if (!isCode(path, testDirectories) || skip(path)) continue;
    for (const raw of addedLines(before ?? "", after ?? "")) {
      const line = raw.trim();
      if (!isBehaviourLine(line)) continue;
      const left = moved.get(moveKey(raw)) ?? 0;
      if (left > 0) moved.set(moveKey(raw), left - 1);
      else out.push({ path, line, raw });
    }
  }
  return out;
}

// The code a change adds: each line added to a code file outside the test directories that is not blank, brackets alone,
// a comment or an import, and not one the change took out elsewhere (a moved line is no new code). files: [{ path, before, after }], before
// null for a new file, after null for a deleted one. Returns [{ path, line }], each line trimmed.
export const newCodeLines = (files, testDirectories, { skip = () => false } = {}) => addedCode(files, testDirectories, skip).map(({ path, line }) => ({ path, line }));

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
export function structuralSigns(files, testDirectories, { skip = () => false } = {}) {
  const added = addedCode(files, testDirectories, skip);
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
function changedCode(files, testDirectories) {
  return files.filter(({ path, before, after }) => isCode(path, testDirectories) && [...addedLines(before ?? "", after ?? ""), ...removedLines({ before, after })].some((line) => isBehaviourLine(line.trim())));
}

// A test file a code refactor changed past its imports: its tests then no longer prove the behaviour unchanged.
function changedTests(files, testDirectories) {
  return files.filter(({ path, before, after }) => inTests(path, testDirectories) && [...addedLines(before ?? "", after ?? ""), ...removedLines({ before, after })].some((line) => line.trim() !== "" && !IMPORT.test(line.trim())));
}

const HAND_BACK = "Change nothing for it: name each behaviour the code still lacks in new_behaviour in your return, and pb hands it to the build as a new test case, whose RED fails first and whose GREEN writes it. Fix only what is wrong in the code that is there";

// Why a step's change outside RED and GREEN is refused, or null: { kind, text }. kind is new-behaviour (more new code
// than a fix takes, with no failing test first), docs-code (the docs step changed code) or tests-changed (a code step of a
// refactoring task changed what its tests check: the task's whole claim is that its tests pass as they are; a cycle's own
// refactor may share a fixture its tests use, and pb runs every closed test after it). step: the checkpoint's step; role: the key's role; files: [{ path, before, after }];
// failingFirst: tests that failed before the change are its RED (a mend of a red suite), so it may write what they need.
export function edgeBehaviourProblem({ step, role = null, files, testDirectories, failingFirst = false }) {
  if (!EDGE_STEPS.has(step)) return null;
  if (step === "docs") {
    const code = changedCode(files, testDirectories);
    return code.length === 0 ? null : { kind: "docs-code", text: `the docs step changed code in ${filesText(code.map(({ path }) => path))}, and documentation changes no behaviour: change only docs and comments, and leave the code as it is. Nothing was committed` };
  }
  if (step === "refactor-step" && role === REFACTOR_CODE_ROLE) {
    const tests = changedTests(files, testDirectories);
    if (tests.length > 0) return { kind: "tests-changed", text: `a refactor of the code changed the tests in ${filesText(tests.map(({ path }) => path))} past their imports, and a refactor changes no behaviour: the tests must still pass as they are, which proves it. Leave the tests as they were (an import that follows a moved file may change), and refactor only the code. Nothing was committed` };
  }
  if (failingFirst) return null;
  const options = step === "config" ? { skip: (path) => CONFIG_NAME.test(baseName(path)) } : {};
  const added = newCodeLines(files, testDirectories, options);
  const signs = SIGN_STEPS.has(step) ? structuralSigns(files, testDirectories, options) : [];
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

// The tests record with these gaps added, each text once: { id, text, from }. from: { stage, attempt, key, step }. prefix
// names the ids: edge-<n> for behaviour a step handed back, acceptance-<n> for an acceptance check still failing.
export function withEdgeGaps(tests, texts, from, prefix = "edge") {
  const gaps = Array.isArray(tests?.edgeGaps) ? tests.edgeGaps : [];
  const known = new Set(gaps.map(({ text }) => text));
  const numbered = gaps.filter(({ id }) => String(id).startsWith(`${prefix}-`)).length;
  const added = [];
  for (const text of texts) {
    if (known.has(text)) continue;
    known.add(text);
    added.push({ id: `${prefix}-${numbered + added.length + 1}`, text, from });
  }
  return { ...tests, edgeGaps: [...gaps, ...added] };
}

const gapsOf = (tests) => (Array.isArray(tests?.edgeGaps) ? tests.edgeGaps : []);

// The gaps no build pass was handed yet.
export const pendingEdgeGaps = (tests) => gapsOf(tests).filter((gap) => gap.handed === undefined);

// A gap is built by a test written for it (a row whose test case or scenario is the gap's id, as the coverage report names
// it) that the cycle closed as pb status shows it (isClosedCycle): RED, then GREEN, or a pass at once that pb proved can
// fail. A new test that passes at once, and fails with the gap's code taken away, proves the behaviour is there (an earlier
// step of the task wrote it) and is now tested (live, build unit T12d: pb status said edge-2's test already passed, and
// the task's end refused it as not built). Never
// by a test the human cut, by existing tests standing for it (no test was written for the gap), or by a test that only
// reads source text (textOnly(row): why, or null; sourceTextOnly). tests: the ledger's tests record; rows: the build's
// latest test rows. Returns each gap with built: the one rule pb status, the task's end and its record read.
// The one other way a gap is built: an existing test the human named for it (pb human edge-test), which pb took only once
// it was at HEAD, was no grep of the source (existingTestProblem), passed, and failed with the gap's code taken away; then
// the gap says by which (by).
// A pass at once, by a new test or a named one, builds a gap only with pb's proof that the test fails without the gap's
// code (shared-node/mutation-proof.mjs): live (2026-12-18), 9 such passes said nothing about the behaviour.
const isProven = (record) => record?.proof !== null && typeof record?.proof === "object";

export function edgeGapStates({ tests, rows = [], textOnly = () => null }) {
  const cut = new Set((Array.isArray(tests?.cut) ? tests.cut : []).map(({ id }) => id));
  const perTest = tests?.perTest ?? {};
  const builds = (row) => {
    const record = perTest[row.test_id];
    const passedAtOnce = record?.covered?.done === true;
    return !cut.has(row.test_id) && isClosedCycle(record) && record?.covered?.guard !== "existing" && (!passedAtOnce || isProven(record.covered)) && textOnly(row) === null;
  };
  return gapsOf(tests).map((gap) => {
    const named = namedTest(gap);
    if (named !== null) return { ...gap, built: true, by: `${EXISTING_TEST_BY}: ${named}` };
    return { ...gap, built: rows.some((row) => (row.test_case_id === gap.id || row.scenario_id === gap.id) && builds(row)) };
  });
}

// ---------- an existing test the human named for a gap ----------
// Live (2026-12-18): the human answered that the gaps' behaviours already had tests in the repo, and pb could only send
// the task back to the build once more. The human names the test (pb human edge-test <gap-id> <file>::<name>); pb takes it
// only when the test is at HEAD, is no grep of the source, passes, and fails when pb takes the behaviour's code away
// (shared-node/mutation-proof.mjs), which tells, better than its imports could, that it runs that code.

export const EXISTING_TEST_BY = "covered by an existing test the human named";
const namedTest = (gap) => (typeof gap?.existingTest?.test_file === "string" && typeof gap.existingTest.test_function === "string" && isProven(gap.existingTest) ? `${gap.existingTest.test_file}::${gap.existingTest.test_function}` : null);

// The code files among paths, outside the test directories: what a gap's behaviour may live in.
export const codeFilesOf = (paths, testDirectories = []) => [...new Set((Array.isArray(paths) ? paths : []).filter((path) => typeof path === "string" && isCode(path, testDirectories)))];

// A path a gap's words name: in backticks, or a word with a folder and a code file's extension.
const NAMED_PATH = /`([^`\s]+)`|(?:^|[\s(])((?:[\w.-]+\/)+[\w.-]+)/g;

// The files a gap's behaviour lives in: the ones recorded when a step handed it back (from.files), and the code files its
// words name.
export function gapFiles(gap) {
  const recorded = Array.isArray(gap?.files) ? gap.files : Array.isArray(gap?.from?.files) ? gap.from.files : [];
  const named = [...String(gap?.text ?? "").matchAll(NAMED_PATH)].map((match) => match[1] ?? match[2]).filter((path) => CODE_FILE.test(path));
  return codeFilesOf([...recorded, ...named]);
}

const withoutExtension = (path) => path.replace(/\.[^./]+$/, "");
const dirOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

// A path made plain: no "." parts, ".." taken back.
function plainPath(path) {
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

const JS_IMPORTS = [/\bfrom\s+["']([^"']+)["']/g, /\bimport\s+["']([^"']+)["']/g, /\b(?:require|import)\(\s*["']([^"']+)["']\s*\)/g];
const PY_IMPORTS = [/^\s*from\s+(\.*[\w.]*)\s+import\b/gm, /^\s*import\s+([\w.]+)/gm];

// What a test file imports, each as a path with no extension: a relative one from the test's folder, a Python dotted name
// as its folders (a leading dot from the test's folder), any other as it is written.
export function importedPaths(text, testFile) {
  const from = dirOf(testFile);
  const js = JS_IMPORTS.flatMap((pattern) => [...String(text ?? "").matchAll(pattern)].map((match) => match[1])).map((spec) => withoutExtension(spec.startsWith(".") ? plainPath(`${from}/${spec}`) : spec));
  const py = /\.py$/i.test(testFile)
    ? PY_IMPORTS.flatMap((pattern) => [...String(text ?? "").matchAll(pattern)].map((match) => match[1])).map((name) => {
      const dots = /^\.*/.exec(name)[0].length;
      const rest = name.slice(dots).replaceAll(".", "/");
      return dots === 0 ? rest : plainPath(`${from}/${"../".repeat(dots - 1)}${rest}`);
    })
    : [];
  return [...new Set([...js, ...py].filter(Boolean))];
}

// Whether a test that imports these paths runs code in file: an import names the file (its folder's index for a folder),
// or the end of its path (a package name, a Python module under a source folder).
export function importsReach(imports, file) {
  const key = withoutExtension(file);
  const keys = [key, key.replace(/\/(?:index|__init__)$/, "")];
  return imports.some((path) => keys.some((one) => one === path || one.endsWith(`/${path}`)));
}

// Why the named test cannot stand for the gap, or null when it may (pb runs it after, and takes it only if it passes and
// then fails with the gap's code taken away).
// text: the test file at HEAD, null when HEAD has none; taskFiles: the code files the task changed, which stand for a gap
// that names no file of its own.
export function existingTestProblem({ gap, testFile, testName, text, taskFiles = [] }) {
  if (typeof text !== "string") return `${testFile} is not in the repo at HEAD: commit the test first, so pb runs the test the repo holds`;
  const body = testBodyOf(text, testName);
  if (body === null) return `there is no test "${testName}" in ${testFile} at HEAD`;
  const grep = sourceTextOnly(body);
  if (grep !== null) return `it ${grep}`;
  const own = gapFiles(gap);
  const files = own.length > 0 ? own : codeFilesOf(taskFiles);
  if (files.length === 0) return "the gap names no file its behaviour lives in, and the task changed no code file, so pb cannot tell that the test runs it";
  // Whether it runs that code is pb's proof to tell (shared-node/mutation-proof.mjs), not what it imports.
  return null;
}

export const unbuiltEdgeGaps = (facts) => edgeGapStates(facts).filter(({ built }) => !built).map(({ built: _built, ...gap }) => gap);

// What a build attempt's finish hands its placeholders step: each unbuilt gap not handed at this attempt yet (one never
// handed, or one an earlier attempt left unbuilt). Once per attempt: a gap handed here and still unbuilt waits for the
// task's end, whose send-back to the build is capped.
export const edgeGapsToHand = ({ tests, rows, stage, textOnly }) => unbuiltEdgeGaps({ tests, rows, textOnly }).filter(({ handed }) => !(handed?.stage === stage.name && handed.attempt === stage.attempt));

// The gaps handed to the build at this stage attempt, still not built, that no test row names (by test_case_id or
// scenario_id). Live (2026-12-18): handed 9 gaps, the placeholders step decided each "is already tested" and wrote none,
// and the task looped back to the safety net until it stopped. Each handed gap gets a test case of its own.
export function gapsWithNoTestCase({ tests, rows = [], stage }) {
  const named = new Set(rows.flatMap((row) => [row.test_case_id, row.scenario_id]));
  return edgeGapStates({ tests, rows }).filter(({ id, built, handed }) => !built && handed?.stage === stage.name && handed.attempt === stage.attempt && !named.has(id));
}

export const noTestCaseText = (gaps) => `the build was handed ${gaps.length === 1 ? "this behaviour" : "these behaviours"} with no test written for ${gaps.length === 1 ? "it" : "them"}, and the test list has no test case for ${gaps.map(({ id, text }) => `${id} (${text})`).join("; ")}. Each needs a new test of its own: "already tested" does not count. Add a row whose test_case_id and scenario_id are the gap's id, and a placeholder for it. If the new test passes at once, that is fine: pb takes the gap's code away and checks that it fails. Only the human can name an existing test for a gap (pb human edge-test). Nothing was committed`;

// The tests record with these gaps marked handed at this stage attempt, each counting how many times it was handed.
export const withGapsHanded = (tests, ids, { name, attempt }) => ({
  ...tests,
  edgeGaps: gapsOf(tests).map((gap) => (ids.includes(gap.id) ? { ...gap, handed: { stage: name, attempt, times: (gap.handed?.times ?? (gap.handed === undefined ? 0 : 1)) + 1 } } : gap)),
});

// The task's end sends the run back to the build for its unbuilt gaps within the send-back cap (auto-route.mjs
// edgeSendBackMayGo); past it, this stop sets the unit aside.
export const EDGE_GAPS_STOP_CODE = TESTS_NOT_BUILT;

const STEP_WORDS = { fix: "fix", mend: "mend", refactor: "refactor", "refactor-step": "refactor step", config: "config change", docs: "docs step", acceptance: "acceptance check" };

// Where a gap came from, in plain words: the stage and step that handed it back, and at which attempt.
export function gapOrigin({ from = {}, refused }) {
  const stage = plainName(from.stage) ?? from.stage ?? "an unknown stage";
  const step = STEP_WORDS[from.step] ?? from.step ?? "step";
  return `from the ${stage}'s ${step}${Number.isInteger(from.attempt) ? ` at attempt ${from.attempt}` : ""}${refused === true ? ", refused as new behaviour with no failing test first" : ""}`;
}

const timesWord = (n) => (n === 1 ? "once" : `${n} times`);
const handedTimes = ({ handed }) => handed?.times ?? (handed === undefined ? 0 : 1);

// What was tried for one gap: how often the build was handed it, or that it came after the build's last attempt.
function gapTried(gap) {
  if (gap.handed === undefined) return "never handed to the build: it was found after the build's last attempt";
  const at = Number.isInteger(gap.handed.attempt) ? `, at its attempt ${gap.handed.attempt}` : "";
  return `handed to the build ${timesWord(handedTimes(gap))}${at}, and no test written for it went RED, then GREEN, or passed at once and then failed with its code taken away`;
}

// What was tried for all of them: the send-backs, how many gaps the build was handed, and how many came too late.
function buildTried(gaps, sentBack) {
  const late = gaps.filter(({ handed }) => handed === undefined).length;
  if (late === 0) return `each was handed to the build ${timesWord(Math.max(0, ...gaps.map(handedTimes)))} as a new test case, and the run was sent back to the build ${timesWord(sentBack)}; no test written for it went RED, then GREEN, or passed at once and then failed with its code taken away`;
  const handed = gaps.length - late;
  const were = (n) => (n === 1 ? "was" : "were");
  const handedPart = handed === 0 ? "" : `; ${handed} of the ${gaps.length} gaps ${were(handed)} handed to it as new test cases, and no test written for ${handed === 1 ? "it" : "them"} went RED, then GREEN, or passed at once and then failed with its code taken away`;
  return `the run was sent back to the build ${timesWord(sentBack)}${handedPart}; ${late} ${were(late)} found after its last attempt, with no attempt left to write ${late === 1 ? "its test" : "their tests"}`;
}

// The stop that sets the unit aside once the way on is spent: each gap with where it came from, what was tried, and the
// choices, none of which skips the behaviour. sentBack: the run's send-backs to the build; hasBuild: whether the task's
// route has a build at all (a refactoring or config route has none to write a test).
export function edgeGapsStop(gaps, { sentBack = 0, hasBuild = true } = {}) {
  const failing = gaps.map((gap) => `${gap.id}: ${gap.text} (${gapOrigin(gap)}${hasBuild ? `; ${gapTried(gap)}` : ""})`);
  const tried = hasBuild ? buildTried(gaps, sentBack) : "this task's route has no build to write a failing test first, and pb refused to write the behaviour without one";
  const why = `the task needs behaviour no test was written for: ${gaps.map(({ text }) => text).join("; ")}`;
  const detail = `The task cannot end: pb handed this behaviour back to the build, because a step outside RED and GREEN would have written it with no failing test first, and it is still not built. ${tried}.`;
  const options = [
    hasBuild
      ? "Tell the session what each behaviour needs, or which test would show it. pb stage fail clears the stop, and pb task end sends the run back to the build once more, which writes a failing test for each first. Do not try to fix pb from this session: report and wait."
      : "Tell the session what each behaviour needs, and open a new feature or bug fix task for it, whose build writes a failing test first. Do not try to fix pb from this session: report and wait.",
    `If a behaviour already has a test in the repo, name it: only you type ! pb human edge-test <gap id> '<test file>::<test name>' (the session may propose which). pb takes it when the test is at HEAD, passes, and fails when pb takes that behaviour's code away (and puts it back), and the gap counts as built.`,
  ];
  // items and noun: what the pane's and the band's bounded summary counts and cuts (glance.mjs stopSummary).
  return { code: EDGE_GAPS_STOP_CODE, why, detail, options, failing, tried, items: gaps.map(({ text }) => text), noun: "behaviour" };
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

// The gaps as a coverage report, the shape the placeholders step reads as coverage_report: one gap per behaviour. Each
// gap's id is its scenario and test case, so the rows written for it name it, and pb can tell when it is built.
export function edgeGapsReport(gaps) {
  return {
    status: "incomplete",
    notes: "Behaviour the task needs that no test covers, found after the build (an acceptance check, a done condition, the review). Add a test case and a placeholder for each gap: its RED fails first, then its GREEN writes it. Give each new row the gap's own id as its test_case_id and scenario_id, so pb knows which gap it builds. Each test must call the code the behaviour runs in and check what it does: pb refuses a test that only reads source text and matches words in it. Every gap needs a new test of its own: \"already tested\" does not count, and only the human can name an existing test for a gap. If a new test passes at once, that is fine: pb takes the gap's code away and checks that it fails, and refuses a test that still passes without it.",
    gaps: gaps.map(({ id, text }) => ({ scenario_id: id, test_case_id: id, description: `${text}. No test covers it yet: write a failing test for it first.` })),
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
