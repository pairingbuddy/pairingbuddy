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

// pb status --action is read more often than a turn ends (the session reads it again after a block, before a step), so the
// same state named by status counts as a loop only past this many readings in a row.
export const STATUS_LOOP_LIMIT = 2 * LOOP_LIMIT;
// A cycle between states (set aside, taken up, set aside) never repeats one state in a row: a state seen this many times in
// the last HISTORY tellings is a loop too, and so is a chain of CHAIN_CAP tellings with HEAD never moving.
export const CYCLE_LIMIT = 3 * LOOP_LIMIT;
const HISTORY = 40;
export const CHAIN_CAP = 60;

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

function crashState(path) {
  try {
    const { at: _at, ...rest } = JSON.parse(readFileSync(path, "utf8"));
    return JSON.stringify(rest);
  } catch {
    return text(path);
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
    // The crash as a step changes it: its verb and message, never the time it was kept, which is new on every crash.
    crashState(join(run, "task", "crash.json")),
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

// Notes one telling of action on the state as it is now, and returns how many times in a row this state was told. source:
// "stop" for the Stop hook, "status" for pb status --action, each counted on its own.
export function noteTold(root, action, source = "stop") {
  try {
    const fingerprint = stateFingerprint(root);
    const head = gitOut(root, ["rev-parse", "HEAD"]).trim();
    const prior = readMarker(root) ?? {};
    const same = prior.fingerprint === fingerprint;
    const count = source === "stop" ? (same ? (prior.count ?? 0) : 0) + 1 : same ? (prior.count ?? 0) : 0;
    const statusCount = source === "status" ? (same ? (prior.statusCount ?? 0) : 0) + 1 : same ? (prior.statusCount ?? 0) : 0;
    const history = [...(Array.isArray(prior.history) ? prior.history : []), fingerprint].slice(-HISTORY);
    const sinceHead = prior.head === head ? (prior.sinceHead ?? 0) + 1 : 1;
    mkdirSync(runDirOf(root), { recursive: true });
    writeFileSync(join(runDirOf(root), LOOP_FILE), JSON.stringify({ fingerprint, action, count, statusCount, history, head, sinceHead }));
    return source === "stop" ? count : statusCount;
  } catch {
    return 1;
  }
}

// Why the marker shows a loop on the state as it is now, or null: the same state told LOOP_LIMIT times by the Stop hook or
// STATUS_LOOP_LIMIT times by status, a state that keeps coming back in a cycle, or a long chain with HEAD never moving.
function loopWhy(marker, fingerprint) {
  if (marker === null || marker.fingerprint !== fingerprint) return null;
  if ((marker.count ?? 0) >= LOOP_LIMIT) return `pb named the same step ${marker.count} times and the run did not move`;
  if ((marker.statusCount ?? 0) >= STATUS_LOOP_LIMIT) return `pb status named the same step ${marker.statusCount} times and the run did not move`;
  const seen = (marker.history ?? []).filter((fp) => fp === fingerprint).length;
  if (seen >= CYCLE_LIMIT) return `the run came back to the same state ${seen} times, going round in a cycle`;
  if ((marker.sinceHead ?? 0) >= CHAIN_CAP) return `pb named ${marker.sinceHead} steps in a row and none of them made a commit`;
  return null;
}

// The loop hold while the marker shows a loop on the state as it is now, else null.
export function loopHold(root) {
  try {
    const marker = readMarker(root);
    const why = loopWhy(marker, stateFingerprint(root));
    if (why === null) return null;
    const step = String(marker.action ?? "").replace(/\s+/g, " ").slice(0, 400);
    return { kind: "loop", why: `${why} (${step})` };
  } catch {
    return null;
  }
}
