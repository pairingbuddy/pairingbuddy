// The mark pb unit status keeps in run/ while it runs: it runs the full suite for minutes, often in the background, and
// the next stage waits on its result. A mark whose process is gone, or older than any suite, counts as no mark, so a
// crash never silences the hooks for good. Node built-ins only.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const UNIT_STATUS_MARK = "unit-status-running.json";

// Longer than a full suite on any project pb has run; past it the mark is stale whatever its process.
export const UNIT_STATUS_STALE_SECONDS = 60 * 60;

const markPath = (root) => join(root, ".pairingbuddy", "run", UNIT_STATUS_MARK);

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

// True while a pb unit status of this run is really running.
export function unitStatusRunning(root, nowMs = Date.now()) {
  try {
    const { pid, startedAt } = JSON.parse(readFileSync(markPath(root), "utf8"));
    const age = (nowMs - Date.parse(startedAt)) / 1000;
    return Number.isInteger(pid) && pid > 0 && age >= 0 && age < UNIT_STATUS_STALE_SECONDS && isAlive(pid);
  } catch {
    return false;
  }
}

// Runs work with the mark in place, and clears it however the work ends. A mark that cannot be written leaves the hooks
// telling the next action as before.
export async function withUnitStatusMark(root, work) {
  try {
    writeFileSync(markPath(root), `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`);
  } catch {
    // The hooks tell as before.
  }
  try {
    return await work();
  } finally {
    rmSync(markPath(root), { force: true });
  }
}
