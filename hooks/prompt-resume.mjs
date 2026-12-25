#!/usr/bin/env node
// UserPromptSubmit hook: the human saying go on lifts their pause (pb human pause), as pb human resume does. Only a bare
// go-on counts (shared-node/pause.mjs isGoOn), and only from a human: the prompt claude -p sends (pb human watch, Solo) is
// never the human's word, so it never lifts a pause. Every prompt also records the session's auto verdict where it survives
// with no run open (shared-node/session-mode.mjs), since the human may have changed the permission mode before it. Never
// blocks a prompt, and a failure here is silent.
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

try {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  try {
    const { recordSessionModeFromHook } = await import("../shared-node/session-mode.mjs");
    recordSessionModeFromHook(payload);
  } catch {
    // The pause below does not depend on it.
  }
  const { clearPause, isGoOn, readPause } = await import("../shared-node/pause.mjs");
  const { isClaudeP } = await import("../shared-node/auto-mode.mjs");
  const human = !isClaudeP();
  const contexts = [];
  if (human && isGoOn(payload.prompt)) {
    try {
      const { findSessionHome, findSessionRoot } = await import("../shared-node/run-root.mjs");
      const cwd = typeof payload.cwd === "string" && isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
      const root = findSessionRoot(cwd, payload.session_id) ?? findSessionHome(cwd, payload.session_id);
      if (root !== null && readPause(root) !== null) {
        clearPause(root);
        contexts.push("Pairing Buddy: the human lifted their pause by saying go on. Run pb status --action and do what it says.");
      }
    } catch {
      // The pause lift never depends on the inbox, and a failure here is silent.
    }
  }
  if (human) {
    try {
      const { announce, writeRecord, sessionGoal } = await import("../shared-node/control-session.mjs");
      const { homedir } = await import("node:os");
      const { join } = await import("node:path");
      // The human's prompt starts a turn: the session is busy until it ends, so no task is routed to it.
      if (typeof payload.session_id === "string") {
        const record = announce({ session_id: payload.session_id, goal: sessionGoal({ cwd: payload.cwd }), state: "working", now: new Date().toISOString(), cwd: payload.cwd });
        writeRecord({ dir: join(homedir(), ".pairingbuddy", "control", "records"), record });
      }
    } catch {
      // Announcing is best effort: the prompt, the inbox and the pause lift go on without it.
    }
    try {
      const { takeInbox } = await import("../shared-node/control-session.mjs");
      const { homedir } = await import("node:os");
      const { join } = await import("node:path");
      const { buildDrift } = await import("../shared-node/build-drift.mjs");
      const { pbBuild } = await import("../shared-node/pb-build.mjs");
      const { sessionBuildOf } = await import("../shared-node/session-build.mjs");
      // On a drifted build a routed entry stays in the inbox for the restarted session, as at the Stop hook.
      if (buildDrift({ loaded: sessionBuildOf(payload.session_id), running: pbBuild() }) === null) {
        const routed = takeInbox({ inboxDir: join(homedir(), ".pairingbuddy", "control", "inbox"), session_id: String(payload.session_id) })
          .map((entry) => entry.task ?? entry.text)
          .filter((text) => typeof text === "string");
        contexts.push(...routed);
      }
    } catch {
      // A bad inbox never costs the human their prompt or their pause lift.
    }
  }
  if (contexts.length > 0) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: contexts.join("\n") } }));
  }
} catch {
  // A prompt is never lost to this hook.
}
