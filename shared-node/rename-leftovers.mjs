// What still names a renamed file by its old path. A step that renames or renumbers a file (a decision record moved to
// the next free number after a base merge brought one with its number, say) updates the links it knows and can miss a
// test that opens the file by path: the suite then fails with ENOENT on a one-line fix (live, 2026-12-25). pb searches
// the tree itself where it pairs a step's renames (checkpoint.mjs planCommit) and where a merge it makes brings renames
// (the Mend task of its conflicts), so the step or the Mend points each line at the new path.
import { spawnSync } from "node:child_process";
import { basename } from "node:path";

import { OUTPUT_MAX_BUFFER } from "./output-buffer.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

// git's output, "" when it found nothing (exit 1, as git grep says), null when it failed.
function gitOut(root, args) {
  const run = spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: OUTPUT_MAX_BUFFER });
  if (run.status === 0) return run.stdout;
  return run.status === 1 ? "" : null;
}

// The renames git pairs between two commits: [{ from, to }].
export function renamesBetween(root, from, to) {
  const out = gitOut(root, ["diff", "-M", "--diff-filter=R", "--name-status", "-z", from, to]);
  if (!out) return [];
  const fields = out.split("\0");
  const renames = [];
  for (let i = 0; i + 2 < fields.length; i += 3) if (fields[i].startsWith("R")) renames.push({ from: fields[i + 1], to: fields[i + 2] });
  return renames;
}

// Whether a line names the file by its name, not as part of a longer name.
function namesFile(text, name) {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1];
    const after = text[at + name.length];
    if ((before === undefined || !/[\w-]/.test(before)) && (after === undefined || !/\w/.test(after))) return true;
  }
  return false;
}

// For each rename, the lines of the tree (tracked files and new ones git does not ignore, pb's own state left out) that
// still name the old file: [{ from, to, lines: ["file:line"] }], only the renames that have any. A file is named by its
// file name, so a relative link counts too. Not judged: a move that keeps the name, an old name another file still has (a
// line may mean that one), a line that names the new name too (a note of the rename), and a file the step may not change
// (mayChange false).
export function renameLeftovers(root, renames, { mayChange = () => true } = {}) {
  if (renames.length === 0) return [];
  const listed = gitOut(root, ["ls-files", "-z", "-co", "--exclude-standard"]);
  if (listed === null) return [];
  const files = listed.split("\0").filter(Boolean);
  const found = [];
  for (const { from, to } of renames) {
    const name = basename(from);
    const newName = basename(to);
    if (name === newName || files.some((file) => file !== from && basename(file) === name)) continue;
    const hits = gitOut(root, ["grep", "--untracked", "-I", "-n", "--null", "-F", "-e", name, "--", ".", ":(exclude).pairingbuddy"]);
    if (!hits) continue;
    const lines = hits
      .split("\n")
      .map((hit) => hit.split("\0"))
      .filter(([file, line, text]) => text !== undefined && file !== from && file !== to && mayChange(file) && namesFile(text, name) && !text.includes(newName))
      .map(([file, line]) => `${file}:${line}`);
    if (lines.length > 0) found.push({ from, to, lines });
  }
  return found;
}

// The words a step or a Mend is told of one rename's leftovers.
export const leftoverText = ({ from, to, lines }) => `${from} → ${to} (still named at ${lines.join(", ")})`;
