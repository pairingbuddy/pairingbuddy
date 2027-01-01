// Finds the run a path or a session belongs to. Hooks import this, so it uses only built-ins and never calls git.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

import { linksWorktree } from "./plan-home.mjs";

// A session id becomes a file name, so one that could climb out of the directory gets no pointer.
const SESSION_ID = /^[\w-][\w.-]*$/;

// Units parked while they wait on the human are run state too: their branches hold work nothing has pushed yet.
const holdsParked = (dir) => entriesOf(join(dir, ".pairingbuddy", "parked")).some((e) => existsSync(join(dir, ".pairingbuddy", "parked", e.name, "parked.json")));

function holdsRun(dir) {
  const run = join(dir, ".pairingbuddy", "run");
  return existsSync(join(run, "task", "ledger.json")) || existsSync(join(run, "unit.json")) || holdsParked(dir);
}

function isLinkedWorktreeTop(dir) {
  try {
    return linksWorktree(readFileSync(join(dir, ".git"), "utf8"));
  } catch {
    return false;
  }
}

// The first directory at or above `start` whose .pairingbuddy/run/ holds run state. An empty run/ is not a run. The walk
// stops at a linked worktree's top: one kept inside the main checkout (<repo>/worktrees/<name>) is a checkout of its own,
// while a repo nested under the run is still the run's.
export function findRunRoot(start) {
  for (let dir = start; ; dir = dirname(dir)) {
    if (holdsRun(dir)) return dir;
    if (isLinkedWorktreeTop(dir) || dir === dirname(dir)) return null;
  }
}

// Outside the worktree, so that a session's run can be found from a cwd that has left it. "-v2": pointers older builds
// wrote may bind a session started in a linked worktree to the main checkout's run, so those are never read.
export const sessionsDirectory = () => join(tmpdir(), "pairingbuddy-sessions-v2");

const pointerPath = (sessionId) => (typeof sessionId === "string" && SESSION_ID.test(sessionId) ? join(sessionsDirectory(), sessionId) : null);

function readPointer(pointer) {
  try {
    return readFileSync(pointer, "utf8");
  } catch {
    return null;
  }
}

// The run this session was bound to, while that run still exists.
export function boundRunRoot(sessionId) {
  const pointer = pointerPath(sessionId);
  const root = pointer === null ? null : readPointer(pointer);
  return root !== null && isAbsolute(root) && holdsRun(root) ? root : null;
}

export const findSessionRoot = (cwd, sessionId) => findRunRoot(cwd) ?? boundRunRoot(sessionId);

// The cwd a hook's call carries, else the hook's own.
export const callCwd = (payload) => (typeof payload?.cwd === "string" && isAbsolute(payload.cwd) ? payload.cwd : process.cwd());

// pb's one root: the project a path is in, the first directory at or above it holding .git. Every pb file lives in its
// .pairingbuddy/, never in a subfolder a shell happened to end in.
export function projectRoot(start) {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dir === dirname(dir)) return null;
  }
}

// Where a call works (sessionHome): the session's run, else (findSessionHome) the home it was bound to while that still
// has .pairingbuddy/, as after a publish, else the project at or above the cwd when pb works there. pbRoot, what a call
// writes under, falls back on the project, then on the cwd outside any repo.
export function findSessionHome(cwd, sessionId) {
  const bound = pointerPath(sessionId) === null ? null : readPointer(pointerPath(sessionId));
  return [bound !== null && isAbsolute(bound) ? bound : null, projectRoot(cwd)].find((dir) => dir !== null && existsSync(join(dir, ".pairingbuddy"))) ?? null;
}
export const sessionHome = (payload, cwd = callCwd(payload)) => findSessionRoot(cwd, payload?.session_id) ?? findSessionHome(cwd, payload?.session_id);
export const pbRoot = (payload, cwd = callCwd(payload)) => sessionHome(payload) ?? projectRoot(cwd) ?? cwd;

// What pb starts, pb stops: a .pairingbuddy/ below the root holding only hooks/*.json is one an older build left where a
// shell ended. Looked for `depth` levels down, past dot folders and node_modules; anything else in it keeps it.
export function sweepStrayState(root, depth = 4) {
  for (const entry of entriesOf(root)) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const stray = join(root, entry.name, ".pairingbuddy");
    if (entriesOf(stray).map((e) => e.name).join() === "hooks" && entriesOf(join(stray, "hooks")).every((e) => e.isFile() && e.name.endsWith(".json"))) rmSync(stray, { recursive: true });
    if (depth > 1) sweepStrayState(join(root, entry.name), depth - 1);
  }
}

function entriesOf(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

export function bindSession(sessionId, root) {
  const pointer = pointerPath(sessionId);
  if (pointer === null || readPointer(pointer) === root) return;
  try {
    mkdirSync(sessionsDirectory(), { recursive: true, mode: 0o700 });
    const temp = `${pointer}.${process.pid}.tmp`;
    writeFileSync(temp, root, { mode: 0o600 });
    renameSync(temp, pointer);
  } catch {
    // Without a pointer only the walk from the cwd finds the run, which must not cost a run its tools.
  }
}
