#!/usr/bin/env node
// A tool finished: this session announces itself to the control session as working again, which also refreshes its record's time.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

try {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  const { announce, writeRecord, sessionGoal } = await import("../shared-node/control-session.mjs");
  const record = announce({ session_id: String(payload.session_id), goal: sessionGoal({ cwd: payload.cwd }), state: "working", now: new Date().toISOString() });
  writeRecord({ dir: join(homedir(), ".pairingbuddy", "control", "records"), record });
} catch {
  // The heartbeat never costs the session its tool result.
}
