// pb's own gaps record: what a session found wrong or missing in pb itself (pb question add --pb-gap), never a decision
// about the project. It is kept under the reports folder, which task cleanup keeps, so it outlives the run and the unit;
// it holds no unit and is no question: the unit's end review lists the unit's gaps for the human to pass on.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const PB_GAPS_FILE = "pb-gaps.json";
export const pbGapsPathOf = (root) => join(root, ".pairingbuddy", "reports", PB_GAPS_FILE);

// Every gap on record, oldest first; none when the record is missing or cannot be read.
export function readPbGaps(root) {
  const path = pbGapsPathOf(root);
  if (!existsSync(path)) return [];
  try {
    const gaps = JSON.parse(readFileSync(path, "utf8"))?.gaps;
    return Array.isArray(gaps) ? gaps.filter((gap) => typeof gap?.text === "string") : [];
  } catch {
    return [];
  }
}

// Adds one gap ({ text, unit?, task? }) with the time it was recorded, and returns how many the record holds.
export function recordPbGap(root, { text, unit = null, task = null }, now = new Date()) {
  const path = pbGapsPathOf(root);
  const gaps = [...readPbGaps(root), { at: now.toISOString(), text, ...(unit === null ? {} : { unit }), ...(task === null ? {} : { task }) }];
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ gaps }, null, 2)}\n`);
  renameSync(temp, path);
  return gaps.length;
}

// The gaps a unit's sessions recorded, for its end review.
export const unitPbGaps = (root, unit) => (typeof unit === "string" && unit !== "" ? readPbGaps(root).filter((gap) => gap.unit === unit) : []);
