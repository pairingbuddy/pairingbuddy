// The skip, only and xfail markers a task added to code. A test may be disabled for a while inside a task, only to unblock
// that task; never for good: pb task end refuses while one the task added is still there, so no ask and no step can turn
// a failing test into a skipped one. Pure: it reads the task's diff (git diff -U0 <start> HEAD), no I/O.
import { codeLines, parseKindOf } from "./parse-check.mjs";

// Where the task's own change starts, for every task-scoped check and the review subject: its start, or, when a base came in
// since, its start merged with that base (mergeTree, a tree with any conflict marked), so neither the base's lines nor an
// earlier task's are the task's, and a conflict's resolution is. The base itself when git cannot merge them.
export const taskOwnStart = (start, base, isAncestor, mergeTree) =>
  start === null || base === null || isAncestor(base, start) ? start : (mergeTree(start, base) ?? base);

// Whether a task's own diff (git diff -U0) only resolves conflicts a base merge left: it adds no line, and every line it
// drops is a conflict marker or lies between a dropped <<<<<<< and its >>>>>>> (one side kept, or both). Anything else
// (a new, deleted or binary file, a mode change) is a real change.
export function onlyResolvesConflicts(diff) {
  let inside = false;
  let dropped = 0;
  for (const raw of String(diff ?? "").split("\n")) {
    if (raw.startsWith("diff --git ")) inside = false;
    if (raw === "" || /^(?:diff --git |index |@@ |--- a\/|\+\+\+ b\/|\\ )/.test(raw)) continue;
    if (!raw.startsWith("-")) return false;
    const line = raw.slice(1);
    dropped += 1;
    if (line.startsWith("<<<<<<< ")) inside = true;
    else if (line.startsWith(">>>>>>> ")) inside = false;
    else if (!inside) return false;
  }
  return dropped > 0;
}

// A marker at the start of a line (after indentation), so a word or a string that only names a skip is none.
const MARKERS = [
  /^@pytest\.mark\.(?:skip|skipif|xfail)\b/,
  /^pytest\.(?:skip|xfail)\(/,
  /^@unittest\.(?:skip|skipIf|skipUnless|expectedFailure)\b/,
  /^(?:it|test|describe|context|suite)\.(?:skip|only|todo)\(/,
  /^(?:xit|xtest|xdescribe|fit|fdescribe|ftest)\(/,
  /^(?:it|test|describe)\([^)]*\{[^}]*\b(?:skip|only|todo)\s*:\s*(?:true|['"`])/,
  /^t\.Skip(?:f|Now)?\(/,
  /^#\[ignore\b/,
  /^@(?:Disabled|Ignore)\b/,
];

// Docs and data name markers without running them.
const NOT_CODE = /\.(?:md|markdown|txt|rst|json|ya?ml|toml|lock|csv|html?)$/i;

const isMarker = (line) => MARKERS.some((pattern) => pattern.test(line.trim()));

// The markers the diff adds, each { file, line, text }, line its number in the new file. One the diff also removes from the
// same file (a move, a reindent) was there before the task, so it is not the task's; one inside a string or a comment of textOf(file) (its text at HEAD) is none.
export function addedSkipMarkers(diff, textOf = () => null) {
  const added = [];
  const removed = new Map();
  let file = null;
  let at = 0;
  for (const raw of String(diff ?? "").split("\n")) {
    if (raw.startsWith("+++ ")) {
      file = raw === "+++ /dev/null" ? null : raw.slice(4).replace(/^b\//, "");
      continue;
    }
    if (raw.startsWith("--- ")) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      at = Number(hunk[1]);
      continue;
    }
    if (file === null || NOT_CODE.test(file)) continue;
    if (raw.startsWith("+")) {
      if (isMarker(raw.slice(1))) added.push({ file, line: at, text: raw.slice(1).trim() });
      at += 1;
    } else if (raw.startsWith("-") && isMarker(raw.slice(1))) {
      const key = `${file}\n${raw.slice(1).trim()}`;
      removed.set(key, (removed.get(key) ?? 0) + 1);
    } else if (raw.startsWith(" ")) at += 1;
  }
  const code = new Map();
  return added.filter(({ file: path, line, text }) => {
    if (!code.has(path)) code.set(path, codeLines(textOf(path), parseKindOf(path)));
    if (code.get(path)?.has(line) === false) return false;
    const key = `${path}\n${text}`;
    const left = removed.get(key) ?? 0;
    if (left === 0) return true;
    removed.set(key, left - 1);
    return false;
  });
}
