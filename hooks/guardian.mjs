#!/usr/bin/env node
// Compact report — after a compaction (SessionStart:compact) injects the run report: `pb status` and the next action.
// With no run found it injects nothing. It keeps no state and writes no file.

import { readFileSync } from "fs";
import { dirname, isAbsolute } from "path";
import { fileURLToPath } from "url";

const GUARDIAN_OPEN = "<pairingbuddy-guardian>";
const GUARDIAN_CLOSE = "</pairingbuddy-guardian>";

const input = JSON.parse(readFileSync(0, "utf8"));
const sessionId = input.session_id || "unknown";

// A failed lookup injects nothing, because this hook must not cost a tool call.
async function compactReport() {
  try {
    const cwd = typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : process.cwd();
    const { findSessionRoot } = await import("../shared-node/run-root.mjs");
    const root = findSessionRoot(cwd, sessionId);
    if (root === null) return "";
    const { readRun, runReport } = await import("../shared-node/next-action.mjs");
    const plugin = dirname(dirname(fileURLToPath(import.meta.url)));
    const auto = input.permission_mode === "auto" || process.env.PAIRINGBUDDY_GATE_POLICY === "auto" || process.env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli";
    return [GUARDIAN_OPEN, runReport(readRun(plugin, root, { auto })), GUARDIAN_CLOSE].join("\n");
  } catch {
    return "";
  }
}

console.log(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: input.hook_event_name || "unknown",
      additionalContext: await compactReport(),
    },
  })
);
