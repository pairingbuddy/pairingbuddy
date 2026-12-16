// The config changes pb knows of: each change the human made through pb (pb human config apply) or accepted (pb human
// accept, the Accept answer) is recorded with its old and new hash in .pairingbuddy/run/config-known.json, which stays in
// the root's run/ when a unit is parked. Every check of a pinned config hash (a test run's read, the gates' config stop,
// pb publish) uses knownConfigChange: a file whose hash is reached from the pin by recorded changes only is the one the
// run may use, whatever unit it is in. An unrecorded step (an edit by hand) still holds. The hash stays the file's bytes:
// pb cannot tell a reviewed hand edit from a stray one, whatever field it touches, so even a timeout-only edit by hand is
// asked once, and a change pb proposed never is. Node built-ins only.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const KNOWN_FILE = "config-known.json";
const knownPath = (root) => join(root, ".pairingbuddy", "run", KNOWN_FILE);

// True when current is pinned, or is reached from it by recorded changes of file.
export function knownConfigChange(changes, file, pinned, current) {
  const seen = new Set([pinned]);
  const queue = [pinned];
  while (queue.length > 0) {
    const hash = queue.shift();
    if (hash === current) return true;
    for (const change of changes) {
      if (change?.file !== file || change.oldHash !== hash || seen.has(change.newHash)) continue;
      seen.add(change.newHash);
      queue.push(change.newHash);
    }
  }
  return false;
}

export function readConfigChanges(root) {
  try {
    const changes = JSON.parse(readFileSync(knownPath(root), "utf8")).changes;
    return Array.isArray(changes) ? changes : [];
  } catch {
    return [];
  }
}

export const isKnownConfig = (root, file, pinned, current) => knownConfigChange(readConfigChanges(root), file, pinned, current);

// Records a change once. With no run/ folder there is no run or unit to know it, so nothing is written.
export function recordConfigChange(root, { file, oldHash, newHash, how }) {
  const path = knownPath(root);
  if (oldHash === newHash || !existsSync(join(root, ".pairingbuddy", "run"))) return;
  const changes = readConfigChanges(root);
  if (changes.some((change) => change.file === file && change.oldHash === oldHash && change.newHash === newHash)) return;
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ changes: [...changes, { file, oldHash, newHash, how, at: new Date().toISOString() }] }, null, 2)}\n`);
  renameSync(temp, path);
}
