import { readUnit } from "./pr-lint-run.mjs";

// The directory a run works in: the worktree the open unit records.
export const resolveRunDirectory = (root) => readUnit(root).worktree ?? root;
