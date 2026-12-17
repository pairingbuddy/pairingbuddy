// No new behaviour without a test, at the edge. Live, a document-template feature (2026-12-17): the build's 34 tests and
// 24 per-cycle reviews missed sections of the target mock, and the safety net's fixers then wrote the missing sections
// themselves, outside RED and GREEN: new behaviour with no failing test first. Every step that may write production code
// outside a cycle (a fix, a mend, the docs step, a config change, a refactor) is judged here on its own change, in code,
// before any test runs; what is new behaviour goes back to the build as a new test case (edge gaps), which writes its
// failing test first. The task's acceptance checks are judged here too, so a gap shows as failing acceptance during the
// build. Pure: pb reads the files and runs the commands.
import { addedLines } from "./final-checks.mjs";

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

// The code a change adds: each line added to a code file outside the test directories that is not blank, brackets alone,
// a comment or an import, and not one the change took out elsewhere (a moved line is no new code). files: [{ path, before, after }], before
// null for a new file, after null for a deleted one. Returns [{ path, line }], each line trimmed.
export function newCodeLines(files, testDirectories, { skip = () => false } = {}) {
  const moved = new Map();
  for (const one of files) for (const line of removedLines(one)) moved.set(line.trim(), (moved.get(line.trim()) ?? 0) + 1);
  const out = [];
  for (const { path, before, after } of files) {
    if (!isCode(path, testDirectories) || skip(path)) continue;
    for (const raw of addedLines(before ?? "", after ?? "")) {
      const line = raw.trim();
      if (!isBehaviourLine(line)) continue;
      const left = moved.get(line) ?? 0;
      if (left > 0) moved.set(line, left - 1);
      else out.push({ path, line });
    }
  }
  return out;
}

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
  const added = newCodeLines(files, testDirectories, step === "config" ? { skip: (path) => CONFIG_NAME.test(baseName(path)) } : {});
  if (added.length <= EDGE_NEW_LINES) return null;
  return { kind: "new-behaviour", text: `the ${step} adds new behaviour with no failing test first: ${added.length} new lines of code in ${filesText(added.map(({ path }) => path))}, more than the ${EDGE_NEW_LINES} a fix of existing code takes. New behaviour is written only by a RED then GREEN. ${HAND_BACK}. Nothing was committed` };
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

// The gaps no build pass was handed yet.
export const pendingEdgeGaps = (tests) => (Array.isArray(tests?.edgeGaps) ? tests.edgeGaps : []).filter((gap) => gap.handed === undefined);

// The gaps as a coverage report, the shape the placeholders step reads as coverage_report: one gap per behaviour.
export function edgeGapsReport(gaps) {
  return {
    status: "incomplete",
    notes: "Behaviour the task needs that no test covers, found after the build (an acceptance check, a done condition, the review). Add a test case and a placeholder for each gap: its RED fails first, then its GREEN writes it.",
    gaps: gaps.map(({ id, text }) => ({ scenario_id: id, description: `${text}. No test covers it yet: write a failing test for it first.` })),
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
