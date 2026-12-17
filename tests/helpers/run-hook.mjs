// Runs the solo-progress hook as a subprocess, the way the hook tests need it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const HOOK_PATH = join(REPO_ROOT, "hooks", "solo-progress.mjs");

const DEFAULT_PAYLOAD = { tool_name: "Write", tool_input: { path: "some/file.py" } };

// With no cwd it runs in a fresh temp folder, never the repo checkout.
export function runHook(envVars, stdinPayload = DEFAULT_PAYLOAD, cwd = undefined) {
  if (cwd === undefined) {
    const dir = mkdtempSync(join(tmpdir(), "run-hook-"));
    try {
      return runHook(envVars, stdinPayload, dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const env = { ...process.env };
  delete env.PAIRINGBUDDY_SOLO;
  Object.assign(env, envVars);
  const result = spawnSync("node", [HOOK_PATH], { input: JSON.stringify(stdinPayload), encoding: "utf8", env, cwd });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
