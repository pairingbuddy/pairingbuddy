// The pb build each Claude Code session loaded, and the marker a drift leaves (shared-node/build-drift.mjs). Hooks import
// this, so it uses only built-ins.
// - <tmpdir>/pairingbuddy-session-builds/<session id>: the build the session-start hook ran on, which is the build of the
//   workflows, the mod and the hooks the session loaded. Kept outside any worktree, since a session may start before a
//   run is open, and keyed by session id as the session pointers are (shared-node/run-root.mjs).
// - .pairingbuddy/pb-changed.json: { sessionId, from, to, at } while a session runs another build than the CLI it calls.
//   Outside run/, as the human's pause is, so it outlives the unit's run folder. A check that finds no drift removes it.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { buildDrift } from "./build-drift.mjs";

const SESSION_ID = /^[\w-][\w.-]*$/;

export const sessionBuildsDirectory = () => join(tmpdir(), "pairingbuddy-session-builds");
const buildPath = (sessionId) => (typeof sessionId === "string" && SESSION_ID.test(sessionId) ? join(sessionBuildsDirectory(), sessionId) : null);
export const driftMarkerPath = (root) => join(root, ".pairingbuddy", "pb-changed.json");

function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, path);
}

export function recordSessionBuild(sessionId, build) {
  const path = buildPath(sessionId);
  if (path === null || typeof build !== "string" || build === "") return;
  writeAtomic(path, build);
}

// The build the session loaded at its latest start, or null when pb never recorded one.
export function sessionBuildOf(sessionId) {
  const path = buildPath(sessionId);
  if (path === null) return null;
  try {
    const build = readFileSync(path, "utf8").trim();
    return build === "" ? null : build;
  } catch {
    return null;
  }
}

export function readDriftMarker(root) {
  try {
    const marker = JSON.parse(readFileSync(driftMarkerPath(root), "utf8"));
    return marker !== null && typeof marker === "object" ? marker : null;
  } catch {
    return null;
  }
}

// Compares the session's loaded build with the CLI's (running: a function, so pb names its own build only when the
// session's is known) and the workflow's when given. On a drift it leaves the marker and returns { from, to }; with none,
// it removes a marker that stands, since the session now runs the build the CLI is, and returns null.
export function noteBuildDrift(root, sessionId, running, { workflow = null } = {}) {
  const loaded = sessionBuildOf(sessionId);
  if (loaded === null && workflow === null) return null;
  const drift = buildDrift({ loaded, running: running(), workflow });
  const marker = readDriftMarker(root);
  if (drift === null) {
    if (marker !== null) rmSync(driftMarkerPath(root), { force: true });
    return null;
  }
  if (marker?.from !== drift.from || marker?.to !== drift.to) writeAtomic(driftMarkerPath(root), `${JSON.stringify({ sessionId, ...drift, at: new Date().toISOString() })}\n`);
  return drift;
}
