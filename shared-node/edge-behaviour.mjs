// No new behaviour without a test, at the edge. Live, a document-template feature (2026-12-17): the build's 34 tests and
// 24 per-cycle reviews missed sections of the target mock, and the safety net's fixers then wrote the missing sections
// themselves, outside RED and GREEN: new behaviour with no failing test first. Every step that may write production code
// outside a cycle (a fix, a mend, the docs step, a config change, a refactor) is judged here on its own change, in code,
// before any test runs; what is new behaviour goes back to the build as a new test case (edge gaps), which writes its
// failing test first. The task's acceptance checks are judged here too, so a gap shows as failing acceptance during the
// build. Pure: pb reads the files and runs the commands.
import { addedLines } from "./final-checks.mjs";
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

// A gap is built only by a test written for it (a row whose test case or scenario is the gap's id, as the coverage report
// names it) that went RED, then GREEN. A covered pass proves nothing new (the behaviour was refused, so it is not there),
// and a test the human cut is off the list. tests: the ledger's tests record; rows: the build's latest test rows.
export function unbuiltEdgeGaps({ tests, rows = [] }) {
  const cut = new Set((Array.isArray(tests?.cut) ? tests.cut : []).map(({ id }) => id));
  const perTest = tests?.perTest ?? {};
  const redThenGreen = ({ test_id: id }) => !cut.has(id) && perTest[id]?.red?.done === true && perTest[id]?.green?.done === true;
  const built = (gap) => rows.some((row) => (row.test_case_id === gap.id || row.scenario_id === gap.id) && redThenGreen(row));
  return gapsOf(tests).filter((gap) => !built(gap));
}

// What a build attempt's finish hands its placeholders step: each unbuilt gap not handed at this attempt yet (one never
// handed, or one an earlier attempt left unbuilt). Once per attempt: a gap handed here and still unbuilt waits for the
// task's end, whose send-back to the build is capped.
export const edgeGapsToHand = ({ tests, rows, stage }) => unbuiltEdgeGaps({ tests, rows }).filter(({ handed }) => !(handed?.stage === stage.name && handed.attempt === stage.attempt));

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

// The stop that sets the unit aside once the way on is spent: each gap with where it came from, what was tried, and the
// choices, none of which skips the behaviour. sentBack: the run's send-backs to the build; hasBuild: whether the task's
// route has a build at all (a refactoring or config route has none to write a test).
export function edgeGapsStop(gaps, { sentBack = 0, hasBuild = true } = {}) {
  const failing = gaps.map((gap) => `${gap.id}: ${gap.text} (${gapOrigin(gap)})`);
  const handed = Math.max(0, ...gaps.map(({ handed }) => handed?.times ?? (handed === undefined ? 0 : 1)));
  const tried = hasBuild
    ? `each was handed to the build ${timesWord(handed)} as a new test case, and the run was sent back to the build ${timesWord(sentBack)}; no test written for it went RED, then GREEN`
    : "this task's route has no build to write a failing test first, and pb refused to write the behaviour without one";
  const why = `the task needs behaviour no test was written for: ${gaps.map(({ text }) => text).join("; ")}`;
  const detail = `The task cannot end: pb handed this behaviour back to the build, because a step outside RED and GREEN would have written it with no failing test first, and it is still not built. ${tried}.`;
  const options = [
    hasBuild
      ? "Tell the session what each behaviour needs, or which test would show it. pb stage fail clears the stop, and pb task end sends the run back to the build once more, which writes a failing test for each first. Do not try to fix pb from this session: report and wait."
      : "Tell the session what each behaviour needs, and open a new feature or bug fix task for it, whose build writes a failing test first. Do not try to fix pb from this session: report and wait.",
  ];
  return { code: EDGE_GAPS_STOP_CODE, why, detail, options, failing, tried };
}

// The gaps as a coverage report, the shape the placeholders step reads as coverage_report: one gap per behaviour. Each
// gap's id is its scenario and test case, so the rows written for it name it, and pb can tell when it is built.
export function edgeGapsReport(gaps) {
  return {
    status: "incomplete",
    notes: "Behaviour the task needs that no test covers, found after the build (an acceptance check, a done condition, the review). Add a test case and a placeholder for each gap: its RED fails first, then its GREEN writes it. Give each new row the gap's own id as its test_case_id and scenario_id, so pb knows which gap it builds.",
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
