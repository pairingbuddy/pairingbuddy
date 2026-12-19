#!/usr/bin/env node
// A tool finished: this session announces itself to the control session as working again, which also refreshes its record's time.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

try {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  const { announce, readRecords, writeRecord, sessionGoal } = await import("../shared-node/control-session.mjs");
  const dir = join(homedir(), ".pairingbuddy", "control", "records");
  const standing = existsSync(dir) ? readRecords({ dir }).find((r) => r.session_id === String(payload.session_id)) : undefined;
  // A standing permission prompt ends only when the prompted tool finishes: another tool finishing leaves the asking record.
  if (standing?.state === "asking" && standing.prompted_tool !== undefined && payload.tool_name !== standing.prompted_tool) process.exit(0);
  const record = announce({ session_id: String(payload.session_id), goal: sessionGoal({ cwd: payload.cwd }), state: "working", now: new Date().toISOString(), cwd: payload.cwd });
  writeRecord({ dir, record });
} catch {
  // The heartbeat never costs the session its tool result.
}
