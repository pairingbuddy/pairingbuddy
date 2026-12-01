import { readFileSync } from "node:fs";
import { join } from "node:path";

// The directory a run works in: the worktree the open unit records.
export const resolveRunDirectory = (root) => {
  const unit = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "unit.json"), "utf8"));
  return unit.worktree;
};
