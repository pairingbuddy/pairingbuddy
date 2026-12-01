import { PrLintRunRefused, readUnit } from "./pr-lint-run.mjs";

// The directory a run works in: the worktree the open unit records, or the root when no unit is open or its record is unreadable.
export const resolveRunDirectory = (root) => {
  try {
    return readUnit(root).worktree ?? root;
  } catch (e) {
    // readUnit refuses with PrLintRunRefused for a missing or unreadable record; anything else is a real failure.
    if (e instanceof PrLintRunRefused) return root;
    throw e;
  }
};
