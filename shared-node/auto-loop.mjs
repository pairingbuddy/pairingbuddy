// The loop guard under auto. The Stop hook blocks every turn end while a route stands, so a step that does not move the run
// would be told for ever. Each time it tells a step it notes the state it told it on; the same state told STALL_AFTER times is
// a loop, which shared-node/next-action.mjs reads as a hold whose route sets the unit aside (shared-node/auto-route.mjs).
// The state is the step's inputs (stateFingerprint), never the ledger's seq, seal or owner, which move on every read.
// Never throws: a guard that fails tells as if no loop stood.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { loopHoldFrom } from "./auto-route.mjs";
import { pbBuild } from "./pb-build.mjs";
import { configFileOf } from "./plan-store.mjs";
import { humanWaitIn } from "./leak-check.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

const HISTORY = 40;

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
  const result = spawnSync("git", args, { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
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

// A pb park's inputs (liftedParks) and a full suite's (no refs), in the fingerprint too: guidance, config, pb build, refs' tips.
export const parkInputs = (root, refs = []) => createHash("sha256").update([...INPUT_FILES.map((name) => text(configFileOf(root, name))), pbBuild(), ...refs.map((ref) => gitOut(root, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]))].join("\0")).digest("hex").slice(0, 16);

// The unit's base (unit.json base) as a ref list, [] when there is none to read.
function baseRefs(unitText) {
  try {
    return [JSON.parse(unitText).base].filter((base) => typeof base === "string" && base !== "");
  } catch {
    return [];
  }
}

// The one fingerprint of what pb's next step is made from (ARCHITECTURE.md, Progress rules: progress is guaranteed in one
// place). pb's step is a function of these inputs and of pb's build, so the step and its inputs are fingerprinted as one:
// HEAD, the branch, the tree outside pb's own state, the base's tip, the unit (its questions and answers), the run's
// records (the ledger with its task text, a crash, the wait on a human line), the parked units, the human's guidance, the config
// and pb's build. The loop guard counts a step told again on it: a refusal a verb meets only by acting, which its
// precondition cannot see (shared-node/preconditions.mjs), is caught here.
export function stateFingerprint(root) {
  const run = runDirOf(root);
  const parkedDir = join(root, ".pairingbuddy", "parked");
  const parked = existsSync(parkedDir) ? readdirSync(parkedDir).sort().join(",") : "";
  const unitText = text(join(run, "unit.json"));
  const parts = [
    gitOut(root, ["rev-parse", "HEAD"]),
    gitOut(root, ["symbolic-ref", "-q", "HEAD"]),
    gitOut(root, ["status", "--porcelain", "--untracked-files=all", "--", ".", ":(exclude).pairingbuddy"]),
    unitText,
    ledgerState(join(run, "task", "ledger.json")),
    // The crash as a step changes it: its verb and message, never the time it was kept, which is new on every crash.
    crashState(join(run, "task", "crash.json")),
    // The wait on the human's line: leak hits not allowed, else the kept refusal (human-wait.mjs humanWaitOf).
    JSON.stringify(humanWaitIn(run) ?? null),
    parked,
    parkInputs(root, baseRefs(unitText)),
  ];
  return createHash("sha256").update(parts.join("\0")).digest("hex");
}

// The human's guidance and the config: what every step reads besides the tree and the run.
const INPUT_FILES = ["human-guidance.json", "test-config.json", "git-config.json", "doc-config.json"];

function readMarker(root) {
  try {
    return JSON.parse(readFileSync(join(runDirOf(root), LOOP_FILE), "utf8"));
  } catch {
    return null;
  }
}

// Notes one telling of action on the state as it is now, and returns how many times this source told this state in the
// marker's history (shared-node/auto-route.mjs loopWhy). source: "stop" for the Stop hook, "status" for pb status --action.
export function noteTold(root, action, source = "stop") {
  try {
    const told = `${source}:${stateFingerprint(root)}`;
    const prior = readMarker(root) ?? {};
    const history = [...(Array.isArray(prior.history) ? prior.history : []), told].slice(-HISTORY);
    mkdirSync(runDirOf(root), { recursive: true });
    writeFileSync(join(runDirOf(root), LOOP_FILE), JSON.stringify({ action, history }));
    return history.filter((one) => one === told).length;
  } catch {
    return 1;
  }
}

// The loop hold while the marker shows a loop on the state as it is now, else null (shared-node/auto-route.mjs loopWhy).
export function loopHold(root) {
  try {
    return loopHoldFrom(readMarker(root), stateFingerprint(root));
  } catch {
    return null;
  }
}
