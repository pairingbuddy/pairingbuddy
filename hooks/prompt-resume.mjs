#!/usr/bin/env node
// UserPromptSubmit hook: the human saying go on lifts their pause (pb human pause), as pb human resume does. Only a bare
// go-on counts (shared-node/pause.mjs isGoOn), and only from a human: the prompt claude -p sends (pb human watch, Solo) is
// never the human's word, so it never lifts a pause. Never blocks a prompt, and a failure here is silent.
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

try {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  const { clearPause, isGoOn, readPause } = await import("../shared-node/pause.mjs");
  const { takeInbox } = await import("../shared-node/control-session.mjs");
  const { homedir } = await import("node:os");
  const { join } = await import("node:path");
  const routed = takeInbox({ inboxDir: join(homedir(), ".pairingbuddy", "control", "inbox"), session_id: String(payload.session_id) })
    .map((entry) => entry.task ?? entry.text)
    .filter((text) => typeof text === "string");
  if (routed.length > 0) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: routed.join("\n") } }));
  }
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
