// Whether a session should stop for a restart onto a newer pb before it is told its next step. The Stop hook asks it where
// it would block: forcing the session on with the old pb can run a stage the newer build would skip.
// - The build on disk (the hook's own, pb-build.mjs) is not the build the session loaded (session-build.mjs): pb was
//   updated under the session. A pb call writes the drift marker that holds the run (build-drift.mjs), but until one runs
//   nothing does, and the hook would push the session on.
// - Self-host: the project is pb's own repo (the same plugin name) and the unit's base holds commits to pb's code that the
//   running build lacks. A stacked unit's base is the plan's own work, so only an unstacked base counts, and only when
//   the repo holds the running build, so git can tell. HEAD is left out: it always holds the unit's own commits.
// Each update is told once per session (keyed by the build or commit it moves to), so the hook cannot loop on it. A build
// that still differs lets every later stop end too, told or not (pbDriftEnd): a background stage that ends wakes the
// session, and a block then would start the next stage on the old build. A self-host lag told once blocks with the next
// step again, since the session's own build is unchanged. A notice that cannot be kept tells nothing.
// Hooks import this, so it uses only built-ins.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { RESTART_FIX, shortBuild } from "./build-drift.mjs";
import { CODE } from "./pb-build.mjs";
import { noteSessionDrift } from "./session-build.mjs";

export const pbUpdatedWords = ({ from, to }) => `pb was updated (${shortBuild(from)} → ${shortBuild(to)}). ${RESTART_FIX}`;

export const selfHostWords = ({ from, to }) => `pb's own repo has pb changes the running pb (${shortBuild(from)}) lacks: move the pinned copy to ${shortBuild(to)}. ${RESTART_FIX}`;

const SESSION_ID = /^[\w-][\w.-]*$/;
const SHA = /^[0-9a-f]{40,64}$/;

const toldPath = (sessionId) => join(tmpdir(), "pairingbuddy-pb-updated", sessionId);

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

// True once for a key in a session, and only when the notice is kept.
function firstTell(sessionId, key) {
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) return false;
  const path = toldPath(sessionId);
  const told = readJson(path)?.told;
  const list = Array.isArray(told) ? told : [];
  if (list.includes(key)) return false;
  try {
    mkdirSync(dirname(path), { recursive: true });
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify({ told: [...list, key] }));
    renameSync(temp, path);
    return true;
  } catch {
    return false;
  }
}

const pluginName = (dir) => readJson(join(dir, ".claude-plugin", "plugin.json"))?.name ?? null;

function git(dir, args) {
  try {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

// { from: running, to: base } when root is pb's own repo and the unit's unstacked base has pb code the running build lacks.
export function selfHostLag({ root, pluginDir, running }) {
  if (typeof running !== "string" || !SHA.test(running)) return null;
  const name = pluginName(pluginDir);
  if (name === null || pluginName(root) !== name) return null;
  const unit = readJson(join(root, ".pairingbuddy", "run", "unit.json"));
  if (unit === null || unit.stackedOn || typeof unit.baseSha !== "string" || !SHA.test(unit.baseSha)) return null;
  if (git(root, ["cat-file", "-e", `${running}^{commit}`]) === null) return null;
  const count = git(root, ["rev-list", "--count", `${running}..${unit.baseSha}`, "--", ...CODE]);
  return count !== null && Number(count) > 0 ? { from: running, to: unit.baseSha } : null;
}

// While the build on disk is not the build the session loaded, every stop ends the turn: { words } tells the update the
// first time for that build, and null words after, so a session a background stage woke is never pushed on before the
// restart. Null when the builds match: the hook goes on as before. running: the build on disk. root: where the drift
// marker goes, so a session idle or waiting on the human, which makes no gate or status call, still shows the restart.
export function pbDriftEnd({ sessionId, running, root = null }) {
  const drift = noteSessionDrift({ sessionId, running: () => running, root });
  if (drift === null) return null;
  return { words: firstTell(sessionId, `build:${drift.to}`) ? pbUpdatedWords(drift) : null };
}

// Self-host only: the words that end the turn for a restart, once per base commit, or null to tell the next step as before.
export function selfHostNotice({ root, sessionId, pluginDir, running }) {
  const lag = selfHostLag({ root, pluginDir, running });
  return lag !== null && firstTell(sessionId, `base:${lag.to}`) ? selfHostWords(lag) : null;
}
