// A verdict pb reached once (a review finding left as is, a refactoring step left undone, a question raised from them) is
// judged again against HEAD before anything acts on it: later commits (the safety net's own fix, a later task's work) may
// have fixed it. Seen live: three rework questions pointed at findings that later commits had already fixed.
// The one rule, deterministic and cheap: a finding was fixed by a later commit when its own place (the file it names, and
// its lines when it names them) changed since the commit it was judged at, and the full suite is green on HEAD. A finding
// that names no file, a commit git cannot diff from, or no green suite on HEAD leaves the verdict as it was.
import { spawnSync } from "node:child_process";
import { OUTPUT_MAX_BUFFER } from "./output-buffer.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

// How many lines off a change may land and still reach a finding's lines: a fix often edits the line above or below.
export const PLACE_MARGIN = 3;

const FILE_LIKE = /^[\w@.~+-][\w@.~+/-]*\.[\w]+$/;

// Where a finding points ({ file, from, to }, lines null when it names none), from its `where` text: "cart.py:3",
// "src/a.mjs:10-20" or "cart.py". Null when it names no file.
export function placeOf(where) {
  const text = String(where ?? "").trim();
  const match = /^([^\s:]+)(?::(\d+)(?:\s*[-–]\s*(\d+))?)?/.exec(text);
  if (match === null || !FILE_LIKE.test(match[1])) return null;
  const from = match[2] === undefined ? null : Number(match[2]);
  const to = match[3] === undefined ? from : Number(match[3]);
  return { file: match[1], from, to: to !== null && from !== null && to < from ? from : to };
}

// The old-side line ranges a `git diff -U0` of one file touched, and whether it deleted the file.
function oldSide(diffText) {
  const text = String(diffText ?? "");
  const ranges = [...text.matchAll(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/gm)].map(([, start, count]) => {
    const first = Number(start);
    const n = count === undefined ? 1 : Number(count);
    // A pure insertion (count 0) lands after its start line.
    return n === 0 ? [first, first + 1] : [first, first + n - 1];
  });
  return { deleted: /^deleted file mode/m.test(text), ranges };
}

// Whether a change (the `git diff -U0` text of the place's file, since the commit it was judged at) reached the place.
export function placeChanged(place, diffText) {
  const { deleted, ranges } = oldSide(diffText);
  if (deleted) return true;
  if (ranges.length === 0) return false;
  if (place.from === null) return true;
  return ranges.some(([a, b]) => a <= place.to + PLACE_MARGIN && b >= place.from - PLACE_MARGIN);
}

// A reader of root's git: (where, since) => whether a later commit changed that place since `since`. Each file's diff is
// read once. A place it cannot read (no file named, no such commit) never counts as changed.
export function changedSince(root) {
  const diffs = new Map();
  const diffOf = (since, file) => {
    const id = `${since}\0${file}`;
    if (!diffs.has(id)) {
      const out = spawnSync("git", ["diff", "-U0", "--no-color", "--no-renames", "--no-ext-diff", since, "HEAD", "--", file], { cwd: unitGitCwd(root), encoding: "utf8", maxBuffer: OUTPUT_MAX_BUFFER });
      diffs.set(id, out.status === 0 ? out.stdout : null);
    }
    return diffs.get(id);
  };
  return (where, since) => {
    const place = placeOf(where);
    if (place === null || typeof since !== "string" || !/^[0-9a-f]{7,64}$/.test(since)) return false;
    const diff = diffOf(since, place.file);
    return diff !== null && placeChanged(place, diff);
  };
}

// The one judge pb reads: (where, since) => fixed by a later commit. suiteGreen says whether the full suite is green on
// HEAD; with none, nothing counts as fixed.
export function laterFixJudge(root, suiteGreen) {
  if (!suiteGreen) return () => false;
  const changed = changedSince(root);
  return (where, since) => changed(where, since);
}
