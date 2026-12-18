// Where git runs for the open unit. A unit can live in its own worktree while the root checkout keeps the run state:
// its record, .pairingbuddy/run/unit.json, names the worktree. Every git call that reads or changes the unit's branch
// (HEAD, merge-base, merge, rebase, status, the tree) runs there, or it reads the root's branch instead (live,
// 2026-12-17: publish judged whether to take the base in from the root's HEAD). Any directory that holds no such record,
// the worktree itself among them, is its own git cwd. Hooks import this, so it uses only built-ins and never calls git.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function unitGitCwd(dir) {
  try {
    const { worktree } = JSON.parse(readFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), "utf8")) ?? {};
    return typeof worktree === "string" && worktree !== "" ? worktree : dir;
  } catch {
    return dir;
  }
}
