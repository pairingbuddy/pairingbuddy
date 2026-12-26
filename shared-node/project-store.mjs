// The project's store (ARCHITECTURE.md, State files): pb's files under run/ that outlive a unit, or that another unit reads,
// live in the main checkout's .pairingbuddy/run/, which every linked worktree of the repo shares. A unit runs in a worktree
// of its own, its follow-up often in another, and a worktree is removed once its unit is done: a file kept under the unit's
// own root went with it. The owners reach each file through projectFileOf; a copy an older pb left under the unit's own
// root is merged into the store's on first read and removed. Node built-ins and the plan store's main checkout rule.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mainCheckoutOf } from "./plan-store.mjs";

// Every file the store holds, by name: the config proposals, the drafts pb opened, the rework ledger and the session's
// auto verdict (session-mode.mjs, which writes it with no merge: only the newest verdict counts). No run's or unit's end
// removes them (unit-files.mjs).
export const PROPOSALS_FILE = "proposals.json";
export const DRAFTS_FILE = "drafts.json";
export const REWORK_LEDGER_FILE = "rework-ledger.json";
export const SESSION_MODE_FILE = "session-mode.json";
export const PROJECT_RUN_FILES = [PROPOSALS_FILE, DRAFTS_FILE, REWORK_LEDGER_FILE, SESSION_MODE_FILE];

// The root whose .pairingbuddy/ is the project's: the main checkout of root's repo, else root itself (the main checkout, a
// folder that is no checkout, as a parked unit's root, or a worktree of a bare repo, which has no main checkout).
export const projectRootOf = (root) => mainCheckoutOf(root) ?? root;

const jsonAt = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

const writeAtomic = (path, value) => {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, path);
};

// The store's run/ folder, made with the '*' .gitignore every run/ has, so nothing in it shows up as untracked.
function ensureRunDir(dir) {
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, ".gitignore"), "*\n", { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
}

// The path of the store's file name, for root's unit. merge(store, own) folds an older pb's copy under root's own run/
// into the store's (store null when it has none yet); a copy that does not read is left where it is.
export function projectFileOf(root, name, merge) {
  const home = projectRootOf(root);
  const shared = join(home, ".pairingbuddy", "run", name);
  if (home === root) return shared;
  ensureRunDir(join(home, ".pairingbuddy", "run"));
  const own = join(root, ".pairingbuddy", "run", name);
  const older = existsSync(own) ? jsonAt(own) : null;
  if (older !== null) {
    writeAtomic(shared, merge(jsonAt(shared), older));
    rmSync(own, { force: true });
  }
  return shared;
}
