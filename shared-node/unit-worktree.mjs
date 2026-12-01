import { execFileSync } from "node:child_process";
import { PrLintRunRefused, readUnit } from "./pr-lint-run.mjs";

// The worktree the open unit records, or null when no unit is open, its record is unreadable, or it was opened the old way.
export const unitWorktreeOf = (root) => {
  try {
    return readUnit(root).worktree ?? null;
  } catch (e) {
    // readUnit refuses with PrLintRunRefused for a missing or unreadable record; anything else is a real failure.
    if (e instanceof PrLintRunRefused) return null;
    throw e;
  }
};

// The directory a run works in: the worktree the open unit records, or the root when there is none.
export const resolveRunDirectory = (root) => unitWorktreeOf(root) ?? root;

// Removes a unit's worktree. Without --force git refuses a worktree with changes, so a dirty one stays (the branch stays
// too). Returns null when it was removed, else the reason git kept it.
export const removeWorktree = (root, worktree) => {
  try {
    execFileSync("git", ["worktree", "remove", worktree], { cwd: root, encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] });
    return null;
  } catch (e) {
    // git names a dirty worktree as "modified or untracked files"; any other refusal is reported with git's own reason.
    const reason = String(e.stderr ?? e.message).trim();
    return /modified or untracked files/.test(reason) ? "it is dirty (it has uncommitted changes)" : `git would not remove it: ${reason}`;
  }
};
