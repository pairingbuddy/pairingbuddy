// Finds the run a path or a session belongs to. Hooks import this, so it uses only built-ins and never calls git.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

// A session id becomes a file name, so one that could climb out of the directory gets no pointer.
const SESSION_ID = /^[\w-][\w.-]*$/;

// Units parked while they wait on the human are run state too: their branches hold work nothing has pushed yet.
const holdsParked = (dir) => {
  try {
    return readdirSync(join(dir, ".pairingbuddy", "parked")).some((id) => existsSync(join(dir, ".pairingbuddy", "parked", id, "parked.json")));
  } catch {
    return false;
  }
};

function holdsRun(dir) {
  const run = join(dir, ".pairingbuddy", "run");
  return existsSync(join(run, "task", "ledger.json")) || existsSync(join(run, "unit.json")) || holdsParked(dir);
}

// A linked worktree's top holds a .git file naming <repo>/.git/worktrees/<name>. A nested repo or a submodule is not one.
function isLinkedWorktreeTop(dir) {
  try {
    return /^gitdir: .*[\\/]worktrees[\\/][^\\/]+\s*$/.test(readFileSync(join(dir, ".git"), "utf8"));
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

const holdsPairingBuddy = (dir) => existsSync(join(dir, ".pairingbuddy"));

// Where a session works when its run has ended and no unit is open, as after a publish: the root it was bound to while it
// still has .pairingbuddy/, else the first directory at or above the cwd that has one, within the same worktree.
export function findSessionHome(cwd, sessionId) {
  const pointer = pointerPath(sessionId);
  const bound = pointer === null ? null : readPointer(pointer);
  if (bound !== null && isAbsolute(bound) && holdsPairingBuddy(bound)) return bound;
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (holdsPairingBuddy(dir)) return dir;
    if (isLinkedWorktreeTop(dir) || dir === dirname(dir)) return null;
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
