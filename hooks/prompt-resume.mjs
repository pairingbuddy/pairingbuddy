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
  if (process.env.CLAUDE_CODE_ENTRYPOINT !== "sdk-cli" && isGoOn(payload.prompt)) {
    const { findSessionHome, findSessionRoot } = await import("../shared-node/run-root.mjs");
    const cwd = typeof payload.cwd === "string" && isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
    const root = findSessionRoot(cwd, payload.session_id) ?? findSessionHome(cwd, payload.session_id);
    if (root !== null && readPause(root) !== null) {
      clearPause(root);
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "Pairing Buddy: the human lifted their pause by saying go on. Run pb status --action and do what it says." } }));
    }
  }
} catch {
  // A prompt is never lost to this hook.
}
