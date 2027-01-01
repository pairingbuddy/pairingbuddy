#!/usr/bin/env node
// StopFailure hook: a turn that ended on an API error (a usage or rate limit, an outage, a failed compaction) never reaches
// the Stop hook, so nothing pb does can carry the session on, and Claude Code ignores what this hook says. It keeps what
// ended the turn, and when a usage limit resets, in run/stop-failure.json, where pb watch (the supervisor the human starts
// for the night) reads it to resume the session at the right time. Never fails.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resetTimeIn } from "../shared-node/watch.mjs";

try {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  const { sessionHome } = await import("../shared-node/run-root.mjs");
  const root = sessionHome(payload);
  if (root !== null) {
    const message = String(payload.last_assistant_message ?? "");
    const resetAt = resetTimeIn(`${message} ${payload.error_details ?? ""}`, Date.now());
    const kept = { error: String(payload.error ?? "unknown"), details: payload.error_details ?? null, message: message.slice(0, 500), session: payload.session_id ?? null, at: new Date().toISOString(), ...(resetAt === null ? {} : { resetAt }) };
    mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
    writeFileSync(join(root, ".pairingbuddy", "run", "stop-failure.json"), `${JSON.stringify(kept, null, 2)}\n`);
  }
} catch {
  // Nothing kept: pb watch then resumes after its default wait.
}
