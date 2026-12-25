// The session's auto verdict where it survives with no run open (shared-node/auto-mode.mjs has the one definition). The
// gate hook records the verdict on an open run's ledger; with every unit parked no run is open, so the hooks that see the
// session's permission_mode (PreToolUse, UserPromptSubmit, SessionStart) also record it here, in the project's store
// (project-store.mjs): one small record of the last verdict, with its mode, its source, when, the session's id and the
// session's process. A newer verdict replaces it, and a session that leaves auto mode is recorded as not auto.
//
// The CLI never sees the permission mode, and an env var set on a Bash call is no one's word: the record is the hook's.
// The CLI names its session by CLAUDE_CODE_SESSION_ID, which only picks the record to read; the record counts only for its
// own session, while the process it names still runs (a resumed session has a new one), and when it is not older than
// that process's start. Node built-ins and pb's own modules only.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

import { POLICY_ENV, autoRunOf, isAutoMode } from "./auto-mode.mjs";
import { ownerProbe, sessionProcess } from "./owner-process.mjs";
import { SESSION_MODE_FILE, projectRootOf } from "./project-store.mjs";
import { findSessionHome, findSessionRoot } from "./run-root.mjs";
import { ownerProcessAlive } from "./stranded.mjs";

export { SESSION_MODE_FILE };
// The source pb stamps on a parked unit's ledger when it takes the unit up on this record (cli/pb.mjs unit switch).
export const SESSION_RECORD_SOURCE = "session-record";
const VERSION = 1;
// The same verdict is written again once it is this old, so the record's time stays close to the session's last call.
const REFRESH_MS = 60_000;
// A session id becomes no path, but it is checked as the run pointers check it (run-root.mjs).
const SESSION_ID = /^[\w-][\w.-]*$/;

const runDirOf = (root) => join(projectRootOf(root), ".pairingbuddy", "run");
export const sessionModePath = (root) => join(runDirOf(root), SESSION_MODE_FILE);

const jsonOr = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
};

// The verdict a hook payload carries, as gate-rules.mjs observedPolicy reads it: the gate policy in the hook's own
// environment (Claude's settings set it), else the permission mode. Null when the payload names no mode and nothing in
// the hook's environment says auto: no verdict, so nothing is recorded.
export function observedSessionMode(payload, env = process.env) {
  if (env[POLICY_ENV] === "auto") return { mode: "auto", auto: true, source: POLICY_ENV };
  const mode = payload?.permission_mode;
  if (isAutoMode(mode, env)) return { mode: typeof mode === "string" && mode !== "" ? mode : "auto", auto: true, source: "permission_mode" };
  return typeof mode === "string" && mode !== "" ? { mode, auto: false, source: "permission_mode" } : null;
}

export const readSessionMode = (root) => {
  const record = jsonOr(sessionModePath(root), null);
  return record !== null && typeof record === "object" && record.v === VERSION ? record : null;
};

// Records the session's verdict from a hook payload, for the main context's calls only, where pb works (the project has a
// .pairingbuddy/). Writes when the verdict, the session or its process changed, or the record grew old; force (a session
// start) always writes. Returns whether it wrote. process: the session's process, read from ps when not given.
export function recordSessionMode(root, payload, { env = process.env, now = Date.now(), force = false, process: given } = {}) {
  const sessionId = payload?.session_id;
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId) || payload.agent_id !== undefined) return false;
  const verdict = observedSessionMode(payload, env);
  if (verdict === null || !existsSync(join(projectRootOf(root), ".pairingbuddy"))) return false;
  const old = readSessionMode(root);
  const same = old !== null && old.sessionId === sessionId && old.mode === verdict.mode && old.auto === verdict.auto && old.source === verdict.source && old.process != null;
  if (!force && same && now - Date.parse(old.at) < REFRESH_MS) return false;
  const proc = given === undefined ? sessionProcess() : given;
  const dir = runDirOf(root);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, ".gitignore"), "*\n", { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const record = { v: VERSION, ...verdict, at: new Date(now).toISOString(), sessionId, process: proc ?? null };
  const path = sessionModePath(root);
  const temp = `${path}.${globalThis.process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(temp, path);
  return true;
}

// The checkout a hook's call is in: the run the session is bound to or works in, else the git checkout at or above the
// call's cwd. Null when neither is found.
function hookRoot(payload, given) {
  if (typeof given === "string") return given;
  const cwd = typeof payload?.cwd === "string" && isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
  const bound = findSessionRoot(cwd, payload?.session_id) ?? findSessionHome(cwd, payload?.session_id);
  if (bound !== null) return bound;
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dir === dirname(dir)) return null;
  }
}

// What a hook calls (hooks/gate.mjs, session-start.mjs, prompt-resume.mjs): records the session's verdict where the call
// is, never throwing, since a hook's own work must not depend on it. root: the checkout when the hook already knows it.
export function recordSessionModeFromHook(payload, { root, force = false } = {}) {
  try {
    if (payload === null || typeof payload !== "object" || payload.agent_id !== undefined || payload.agent_type !== undefined) return false;
    const at = hookRoot(payload, root);
    return at === null ? false : recordSessionMode(at, payload, { force });
  } catch {
    return false;
  }
}

// Whether a record counts for the session named sessionId: it says auto, it is that session's, the process it names
// still runs (probe: what this host says of it now, ownerProbe), and it is not older than that process's start. Pure.
export function recordCounts(record, { sessionId, probe }) {
  if (record?.auto !== true || typeof sessionId !== "string" || sessionId === "" || record.sessionId !== sessionId) return false;
  if (ownerProcessAlive({ process: record.process }, probe) !== true) return false;
  const at = Date.parse(record.at);
  const start = Date.parse(record.process.start);
  return Number.isFinite(at) && (!Number.isFinite(start) || at >= start);
}

// Whether the session's record says auto now, for the CLI's own session (CLAUDE_CODE_SESSION_ID picks the record; it
// declares nothing). probe is read from ps when not given, and only for a record that could count.
export function sessionAuto(root, { sessionId = process.env.CLAUDE_CODE_SESSION_ID, probe } = {}) {
  const record = readSessionMode(root);
  if (record?.auto !== true || record.sessionId !== sessionId) return false;
  return recordCounts(record, { sessionId, probe: probe === undefined ? ownerProbe({ process: record.process }) : probe });
}

// The one reader of "is pb in auto mode now" for the CLI: the ledger it judges says auto (an open run's, or a parked
// unit's own); else an open run's ledger rules while a run is open; else, with no run open, the session's record does.
export function autoNow(root, ledger = null, options = {}) {
  if (autoRunOf(ledger)) return true;
  const open = join(root, ".pairingbuddy", "run", "task", "ledger.json");
  if (existsSync(open)) return autoRunOf(jsonOr(open, null));
  return sessionAuto(root, options);
}
