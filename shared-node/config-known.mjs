// The config changes pb knows of, the one record of them: each change the human made through pb (pb human config apply),
// accepted (pb human accept), or made by hand to a file every test run can use (test-run.mjs readTestConfig) is recorded
// with its old and new hash in .pairingbuddy/run/config-known.json, which stays in the root's run/ when a unit is parked;
// a change applied before that record existed is read back from the applied proposals (proposalChanges). The run and
// the unit keep the hashes they opened with, never moved: every check of a pinned config hash (a test run's read, the
// gates' config facts, pb publish) asks isKnownConfig whether the file as it stands is reached from that pin by known
// changes. Node built-ins only.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PROPOSABLE, readProposals, valueAt, withValue } from "./config-propose.mjs";
import { configFileOf } from "./plan-store.mjs";

export const KNOWN_FILE = "config-known.json";
const knownPath = (root) => join(root, ".pairingbuddy", "run", KNOWN_FILE);
const T = "test-config.json";
const G = "git-config.json";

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

const hashOf = (text) => createHash("sha256").update(text).digest("hex");
// The bytes pb human config apply writes.
const written = (object) => `${JSON.stringify(object, null, 2)}\n`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The object with the dotted key put back to old: removed when it held nothing (a proposal records a missing key as null).
function putBack(object, key, old) {
  if (old !== null) return withValue(object, key, old);
  const parts = key.split(".");
  const copy = structuredClone(object);
  const parent = parts.slice(0, -1).reduce((node, part) => (node !== null && typeof node === "object" ? node[part] : undefined), copy);
  if (parent !== null && typeof parent === "object") delete parent[parts.at(-1)];
  return copy;
}

// The changes the applied proposals made, read back from each file as it stands (texts: { file: its text, or null }):
// newest first, each proposal's change is undone on the file as pb wrote it, giving the hash before it. Pure. The walk
// starts at the file as it stands, so a hand edit after a proposal is in every hash it gives and never links an older pin;
// it stops at a key the file no longer holds as the proposal set it. This is how a change applied through pb before
// config-known.json existed is known (live, 2026-12-16: a parked publish run held on a proposal applied that morning).
export function proposalChanges(proposals, texts) {
  const changes = [];
  const all = Array.isArray(proposals) ? proposals : [];
  for (const file of Object.keys(texts)) {
    let object;
    try {
      object = JSON.parse(texts[file]);
    } catch {
      continue;
    }
    const applied = all.filter((one) => one?.file === file && one.status === "applied" && typeof one.key === "string");
    for (const proposal of applied.reverse()) {
      if (!same(valueAt(object, proposal.key), proposal.new)) break;
      let before;
      try {
        before = putBack(object, proposal.key, proposal.old ?? null);
      } catch {
        break;
      }
      changes.push({ file, oldHash: hashOf(written(before)), newHash: hashOf(written(object)), how: "applied" });
      object = before;
    }
  }
  return changes;
}

const textOr = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

function proposalsOf(root) {
  try {
    return readProposals(root);
  } catch {
    return [];
  }
}

function recordedChanges(root) {
  try {
    const changes = JSON.parse(readFileSync(knownPath(root), "utf8")).changes;
    return Array.isArray(changes) ? changes : [];
  } catch {
    return [];
  }
}

// The recorded changes, and those the applied proposals made (proposalChanges).
export function readConfigChanges(root) {
  const texts = Object.fromEntries(PROPOSABLE.map((file) => [file, textOr(configFileOf(root, file))]));
  return [...recordedChanges(root), ...proposalChanges(proposalsOf(root), texts)];
}

export const isKnownConfig = (root, file, pinned, current) => knownConfigChange(readConfigChanges(root), file, pinned, current);

// Records a change once. With no run/ folder there is no run or unit to know it, so nothing is written.
export function recordConfigChange(root, { file, oldHash, newHash, how }) {
  const path = knownPath(root);
  if (oldHash === newHash || !existsSync(join(root, ".pairingbuddy", "run"))) return;
  const changes = recordedChanges(root);
  if (changes.some((change) => change.file === file && change.oldHash === oldHash && change.newHash === newHash)) return;
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ changes: [...changes, { file, oldHash, newHash, how, at: new Date().toISOString() }] }, null, 2)}\n`);
  renameSync(temp, path);
}
