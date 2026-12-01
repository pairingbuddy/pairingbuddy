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
