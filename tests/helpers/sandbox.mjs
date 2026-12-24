// Temp working folders for tests that run a hook or script as a subprocess, removed when the test ends.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { planMarkdown } from "./progress-status.mjs";

// A fresh temp folder, removed after the test t.
export function tempDir(t, prefix = "pb-test-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A temp folder that already holds the .pairingbuddy directory.
export function soloDir(t) {
  const dir = tempDir(t, "solo-");
  mkdirSync(join(dir, ".pairingbuddy"));
  return dir;
}

export function pbFile(dir, ...parts) {
  return join(dir, ".pairingbuddy", ...parts);
}

export function readSoloStatus(dir) {
  return readFileSync(pbFile(dir, "solo-status"), "utf8");
}

// What Python's str.splitlines gives: the lines, with no empty last one for a final newline.
export function splitLines(text) {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

export function nonEmptyLines(text) {
  return splitLines(text).filter((line) => line.trim() !== "");
}

// The env that turns solo mode on.
export const SOLO = { PAIRINGBUDDY_SOLO: "true" };

// Writes dir/plan.md with the given counts and returns the env that points the hook at it.
export function planEnv(dir, checked, unchecked, extra = {}) {
  const planFile = join(dir, "plan.md");
  writeFileSync(planFile, planMarkdown(checked, unchecked));
  return { ...SOLO, PAIRINGBUDDY_PLAN_PATH: planFile, ...extra };
}
