// The human's pause and each session's latest start, as files. Hooks import this, so it uses only built-ins.
// - .pairingbuddy/paused.json: written by pb human pause (or pb stage fail on a usage limit), removed by pb human resume
//   or the human saying go on. Outside run/, so it outlives the unit's run folder.
// - .pairingbuddy/run/session-starts.json: { <session id>: <ISO time> } of the latest Claude Code process start of each
//   session (SessionStart, startup or resume). A stage started before it ran in a process that is gone.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const pausePath = (root) => join(root, ".pairingbuddy", "paused.json");
const startsPath = (root) => join(root, ".pairingbuddy", "run", "session-starts.json");

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value)}\n`);
  renameSync(temp, path);
}

// A pause stands until it is lifted, or, for a hold with a set end (a usage limit's reset), until that end has passed.
export const pauseStands = (pause, now) => pause !== null && !(Date.parse(pause.until ?? "") <= now);

// { at, why?, until? } while the pause stands, else null.
export function readPause(root, now = Date.now()) {
  const json = readJson(pausePath(root));
  const pause = json !== null && typeof json === "object" ? json : existsSync(pausePath(root)) ? { at: null } : null;
  return pauseStands(pause, now) ? pause : null;
}

export const writePause = (root, at = new Date().toISOString(), hold = {}) => writeJson(pausePath(root), { at, ...hold });

// The hold a usage limit puts on the run ({ resetAt } of shared-node/watch.mjs limitIn): it ends on its own at the reset,
// or, with no reset time given, when the human resumes it.
export const limitHold = ({ resetAt }) => ({ why: `usage limit reached; ${resetAt === null ? "type ! pb human resume to go on" : `resumes after ${resetAt}`}`, ...(resetAt === null ? {} : { until: resetAt }) });
export const clearPause = (root) => rmSync(pausePath(root), { force: true });

// The session's latest process start (ISO), or null.
export function sessionStartOf(root, sessionId) {
  const starts = readJson(startsPath(root));
  return typeof sessionId === "string" && typeof starts?.[sessionId] === "string" ? starts[sessionId] : null;
}

export function recordSessionStart(root, sessionId, at = new Date().toISOString()) {
  if (typeof sessionId !== "string" || sessionId === "") return;
  writeJson(startsPath(root), { ...(readJson(startsPath(root)) ?? {}), [sessionId]: at });
}

// A prompt that is only "go on" or the like: the human lifting their pause. Anything longer is an instruction, not a go-on.
const GO_ON = new Set(["go on", "continue", "resume", "keep going", "carry on", "go ahead"]);
export const isGoOn = (prompt) => typeof prompt === "string" && GO_ON.has(prompt.trim().toLowerCase().replace(/[.!\s]+$/, ""));
