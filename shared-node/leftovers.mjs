// What a run leaves uncommitted, told apart from what was there before it. The run's ledger keeps tree.at: each dirty
// path pb accounts as no step's change (the tree as the run found it, and files pb's own test runs wrote), with the git
// blob of its content then. A path dirty now with other content is a change made during the run: a step that listed it
// owns it, and one no step listed is either a step's miss or the human's, which pb never commits.
// Live case, Task 115d (2026-12-01): tests/js_suite.py, changed by a step that did not list it, stayed uncommitted
// through the build and the safety net, and pb task end refused the dirty tree.
import { spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";

import { remainingFiles } from "./checkpoint.mjs";
import { OUTPUT_MAX_BUFFER } from "./output-buffer.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

// A deleted path has no blob: it is kept as this word.
export const DELETED = "deleted";
// More dirty paths than this and the ledger keeps no record: pb cannot tell a step's change from the tree it found.
export const MAX_TREE_PATHS = 1000;

const isFile = (root, path) => {
  try {
    const stat = lstatSync(join(root, path));
    return stat.isFile() || stat.isSymbolicLink();
  } catch {
    return false;
  }
};

// Every path a commit has not taken (pb's state directory and ignored files left out), with its content's blob now.
export function dirtyOids(root) {
  const paths = remainingFiles(root);
  const files = paths.filter((path) => isFile(root, path));
  const oids = {};
  if (files.length > 0) {
    const result = spawnSync("git", ["hash-object", "--no-filters", "--stdin-paths"], { cwd: unitGitCwd(root), input: `${files.join("\n")}\n`, encoding: "utf8", maxBuffer: OUTPUT_MAX_BUFFER });
    if (result.status !== 0) throw new Error(`git hash-object failed: ${(result.stderr ?? "").trim()}`);
    result.stdout.trim().split("\n").forEach((oid, i) => { oids[files[i]] = oid; });
  }
  for (const path of paths) if (!Object.hasOwn(oids, path)) oids[path] = DELETED;
  return oids;
}

// The paths dirty now whose content is not what tree.at accounts for.
export const changedSince = (now, at) => Object.keys(now).filter((path) => at[path] !== now[path]).sort();

// The record a ledger keeps, or null when the tree has too many dirty paths to keep.
export const treeRecord = (oids) => (Object.keys(oids).length > MAX_TREE_PATHS ? null : { at: oids });

// tree.at once a pb test run wrote the files in written: they join what the run accounts as no step's change.
export function withWritten(at, written, now) {
  const next = { ...at };
  for (const path of written) if (Object.hasOwn(now, path)) next[path] = now[path];
  return Object.keys(next).length > MAX_TREE_PATHS ? null : next;
}

// The files a pb run of tests wrote: dirty after it with other content than before it, and listed by no step.
export const writtenDuring = (before, after, claimed) => Object.keys(after).filter((path) => before[path] !== after[path] && !claimed.has(path)).sort();

// The files pb's own test runs wrote (tree.written): accounted in tree.at so no step is blamed for them, but pb's, not the
// human's.
const writtenOf = (ledger) => new Set(Array.isArray(ledger?.tree?.written) ? ledger.tree.written : []);

// The dirty paths that are the human's own: those tree.at holds (the tree as the run found it), less the files pb's own
// test runs wrote. With no run, or a run that kept no tree record, every dirty path is taken for the human's, since pb
// cannot tell. pb never moves these (H5), and they hold nothing up: setting a unit aside never touches them.
export function ownChanges(root, ledger) {
  const now = dirtyOids(root);
  const at = ledger?.tree?.at;
  if (at === undefined || at === null) return Object.keys(now).sort();
  const written = writtenOf(ledger);
  return Object.keys(now).filter((path) => Object.hasOwn(at, path) && !written.has(path)).sort();
}

// The dirty paths the run itself left uncommitted: everything dirty that tree.at does not hold, and the files pb's own test
// runs wrote. Empty with no tree record.
export function runLeftovers(root, ledger) {
  const at = ledger?.tree?.at;
  if (at === undefined || at === null) return [];
  const written = writtenOf(ledger);
  return Object.keys(dirtyOids(root)).filter((path) => !Object.hasOwn(at, path) || written.has(path)).sort();
}
