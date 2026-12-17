// The solo-status a hook run leaves behind, run once per test file and shared by its tests so no test spawns its own.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runHook } from "./run-hook.mjs";

const AGENT_PAYLOAD = { tool_name: "Agent", tool_input: { subagent_type: "test-agent" } };

export function planMarkdown(checked, unchecked) {
  const lines = ["# Plan\n"];
  for (let i = 1; i <= checked; i++) lines.push(`- [x] Completed task ${i}`);
  for (let i = 1; i <= unchecked; i++) lines.push(`- [ ] Incomplete task ${i}`);
  return `${lines.join("\n")}\n`;
}

function statusAfterHook(prefix, envVars, planFile) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(dir, ".pairingbuddy"), { recursive: true });
  const env = { PAIRINGBUDDY_SOLO: "true", ...envVars };
  if (planFile) {
    writeFileSync(join(dir, "plan.md"), planFile);
    env.PAIRINGBUDDY_PLAN_PATH = join(dir, "plan.md");
  }
  runHook(env, AGENT_PAYLOAD, dir);
  return readFileSync(join(dir, ".pairingbuddy", "solo-status"), "utf8");
}

let known;
let unknown;

// A plan with 3 checked and 4 unchecked boxes.
export function knownProgressStatus() {
  known ??= statusAfterHook("known-progress-", {}, planMarkdown(3, 4));
  return known;
}

// No plan available.
export function unknownProgressStatus() {
  unknown ??= statusAfterHook("unknown-progress-", {}, null);
  return unknown;
}
