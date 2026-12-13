// The loop guard under auto. The Stop hook blocks every turn end while a route stands, so a step that does not move the run
// would be told for ever. Each time it tells a step it notes the state it told it on; the same state told LOOP_LIMIT times is
// a loop, which shared-node/next-action.mjs reads as a hold whose route sets the unit aside (shared-node/auto-route.mjs).
// The state is what a step changes: HEAD, the tree, the run's records and the parked units, never the ledger's seq, seal or
// owner, which move on every read. Never throws: a guard that fails tells as if no loop stood.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { LOOP_LIMIT } from "./auto-route.mjs";

export const LOOP_FILE = "auto-loop.json";

const runDirOf = (root) => join(root, ".pairingbuddy", "run");

const text = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

const gitOut = (root, args) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return result.status === 0 ? result.stdout : "";
};

// The ledger as a step changes it: its seq, seal and owner move on every read, and the stalls and waits pb records while the
// run waits are no step's, so they are left out.
function ledgerState(path) {
  try {
    const { seq: _seq, sha: _sha, owner: _owner, stalls: _stalls, stopWaits: _s, gateWaits: _g, permissionWaits: _p, idleWaits: _i, ...rest } = JSON.parse(readFileSync(path, "utf8"));
    return JSON.stringify(rest);
  } catch {
    return "";
  }
}

export function stateFingerprint(root) {
  const run = runDirOf(root);
  const parkedDir = join(root, ".pairingbuddy", "parked");
  const parked = existsSync(parkedDir) ? readdirSync(parkedDir).sort().join(",") : "";
  const parts = [
    gitOut(root, ["rev-parse", "HEAD"]),
    gitOut(root, ["status", "--porcelain"]),
    text(join(run, "unit.json")),
    // stall.json is the hook's own record, like the ledger's stalls: left out.
    ledgerState(join(run, "task", "ledger.json")),
    text(join(run, "task", "crash.json")),
    text(join(run, "human-wait.json")),
    parked,
  ];
  return createHash("sha256").update(parts.join("\0")).digest("hex");
}

function readMarker(root) {
  try {
    return JSON.parse(readFileSync(join(runDirOf(root), LOOP_FILE), "utf8"));
  } catch {
    return null;
  }
}

// Notes one telling of action on the state as it is now, and returns how many times in a row this state was told.
export function noteTold(root, action) {
  try {
    const fingerprint = stateFingerprint(root);
    const prior = readMarker(root);
    const count = prior?.fingerprint === fingerprint ? (prior.count ?? 0) + 1 : 1;
    mkdirSync(runDirOf(root), { recursive: true });
    writeFileSync(join(runDirOf(root), LOOP_FILE), JSON.stringify({ fingerprint, action, count }));
    return count;
  } catch {
    return 1;
  }
}

// The loop hold while the state the Stop hook told LOOP_LIMIT times still stands, else null.
export function loopHold(root) {
  try {
    const marker = readMarker(root);
    if (marker === null || (marker.count ?? 0) < LOOP_LIMIT || marker.fingerprint !== stateFingerprint(root)) return null;
    const step = String(marker.action ?? "").replace(/\s+/g, " ").slice(0, 400);
    return { kind: "loop", why: `pb named the same step ${marker.count} times and the run did not move (${step})` };
  } catch {
    return null;
  }
}
