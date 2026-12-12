import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

// The root checkout the directory belongs to: the directory itself in a plain checkout, the main checkout from a linked worktree.
export const rootCheckoutOf = (dir) => {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    return dirname(common);
  } catch (e) {
    const unregistered = unregisteredWorktreeRoot(dir);
    if (unregistered === null) throw e;
    return unregistered;
  }
};

// The root checkout a worktree names in its .git file when git already unregistered it (the file points at a gitdir
// <root>/.git/worktrees/<name> that is gone), or null when the directory is not such a leftover.
const unregisteredWorktreeRoot = (dir) => {
  try {
    const match = readFileSync(join(dir, ".git"), "utf8").match(/^gitdir:\s*(.+)$/m);
    return match === null ? null : dirname(dirname(dirname(match[1].trim())));
  } catch {
    return null;
  }
};

// The checkout that holds an open unit's plan. The plan is git-ignored, so a unit's worktree has no copy: it is read and
// written in the root checkout unless the directory has one. The directory itself when neither holds it, or git knows no
// repository there, so the caller's own error names the path it was given.
export const planRootOf = (root, plan) => {
  if (existsSync(join(root, plan))) return root;
  try {
    const main = rootCheckoutOf(root);
    return existsSync(join(main, plan)) ? main : root;
  } catch {
    return root;
  }
};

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
