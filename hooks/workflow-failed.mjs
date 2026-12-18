#!/usr/bin/env node
// PostToolUseFailure and PermissionDenied hook: a Workflow call that failed before its run started, or that auto mode
// denied, leaves its stage marked started with no run, and every reader takes it for starting until the 120-second lease
// runs out: the Stop hook stays silent and a question gets through. Here the start is freed at once (pb stage release does
// the same), so pb status --action names the start again. A denied pb step is also handed back to the session as one it
// may retry (the PermissionDenied retry field), since pb named it and nothing else moves the run on, at most
// PERMISSION_RETRIES times for the same call in a session (shared-node/auto-route.mjs): a call the classifier keeps denying
// is left denied, never retried for ever. Never fails the call.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)));
const PREFIX = "pairingbuddy:";

const isStageCall = (payload) => payload?.tool_name === "Workflow" && typeof payload.tool_input?.name === "string" && payload.tool_input.name.startsWith(PREFIX);
const isPbCommand = (payload) => payload?.tool_name === "Bash" && typeof payload.tool_input?.command === "string" && payload.tool_input.command.includes(`${PLUGIN}/cli/pb.mjs`);

async function freeStart(payload) {
  const { findSessionRoot } = await import("../shared-node/run-root.mjs");
  const cwd = typeof payload.cwd === "string" && isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
  const root = findSessionRoot(cwd, payload.session_id);
  if (root === null) return;
  const { updateLedger } = await import("../shared-node/ledger.mjs");
  const { isStageUnstarted } = await import("../shared-node/stages.mjs");
  const stage = payload.tool_input.name.slice(PREFIX.length);
  updateLedger(join(root, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) =>
    isStageUnstarted(ledger) && ledger.stage.name === stage && ledger.stage.startedAt !== null ? { ...ledger, stage: { ...ledger.stage, startedAt: null } } : ledger);
}

// Counts one more retry of this call in this session, and says whether it may go. A count that cannot be kept lets none go.
async function retryMayGo(payload) {
  const { permissionRetryMayGo } = await import("../shared-node/auto-route.mjs");
  try {
    const path = join(tmpdir(), `pairingbuddy-permission-retries-${encodeURIComponent(String(payload.session_id))}.json`);
    const counts = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    const call = JSON.stringify([payload.tool_name, payload.tool_input?.name ?? payload.tool_input?.command ?? ""]);
    const used = Number.isInteger(counts[call]) ? counts[call] : 0;
    writeFileSync(path, JSON.stringify({ ...counts, [call]: used + 1 }));
    return permissionRetryMayGo(used);
  } catch {
    return false;
  }
}

try {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  if (isStageCall(payload)) await freeStart(payload);
  if (payload.hook_event_name === "PermissionDenied" && (isStageCall(payload) || isPbCommand(payload)) && (await retryMayGo(payload))) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionDenied", retry: true } }));
  }
} catch {
  // A hook that fails here leaves the start to its lease, as before.
}
