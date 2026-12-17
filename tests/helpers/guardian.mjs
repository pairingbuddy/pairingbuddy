// Runs hooks/guardian.mjs as a subprocess against a temp folder, the way the guardian tests need it.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "./run-hook.mjs";

export const GUARDIAN_PATH = join(REPO_ROOT, "hooks", "guardian.mjs");

// Invokes the guardian with stdin JSON in the folder dir and returns the parsed JSON it prints and the path of the
// session state file. With elapsedMs, a state file is written first whose lastInjection is that long ago.
export function runGuardian(
  dir,
  { sessionId = "test-session", toolName, toolInput, envExtra = {}, args = [], elapsedMs, hookEventName = "PostToolUse" } = {},
) {
  const stateDir = join(dir, ".pairingbuddy", "hooks");
  mkdirSync(stateDir, { recursive: true });
  const sessionFile = join(stateDir, `${sessionId}.json`);

  if (elapsedMs !== undefined) {
    const lastInjection = new Date(Date.now() - elapsedMs).toISOString();
    writeFileSync(sessionFile, JSON.stringify({ lastInjection, trigger: "timer" }));
  }

  const stdinData = { session_id: sessionId, hook_event_name: hookEventName };
  if (toolName !== undefined) stdinData.tool_name = toolName;
  if (toolInput !== undefined) stdinData.tool_input = toolInput;

  // Tests start clean: PAIRINGBUDDY_SOLO comes only from envExtra.
  const env = { ...process.env };
  delete env.PAIRINGBUDDY_SOLO;
  Object.assign(env, envExtra);

  const result = spawnSync("node", [GUARDIAN_PATH, ...args], { input: JSON.stringify(stdinData), encoding: "utf8", cwd: dir, env });
  return { output: JSON.parse(result.stdout), sessionFile };
}
