// The config changes pb knows of: each change the human made through pb (pb human config apply) or accepted (pb human
// accept, the Accept answer) is recorded with its old and new hash in .pairingbuddy/run/config-known.json, which stays in
// the root's run/ when a unit is parked; a change applied before that record existed is read back from the applied
// proposals (proposalChanges). Every check of a pinned config hash (a test run's read, the gates' config stop, pb publish)
// uses knownConfigChange: a file whose hash is reached from the pin by known changes only is the one the run may use,
// whatever unit it is in. An unrecorded step (an edit by hand) still holds. The hash stays the file's bytes: pb cannot
// tell a reviewed hand edit from a stray one, whatever field it touches, so even a timeout-only edit by hand is asked
// once, and a change pb proposed never is. Node built-ins only.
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

// The words of every refusal pb gives on a pinned test-config the file no longer matches (test-run.mjs ConfigHashChanged,
// and the run's stop for the human that carries it).
export const isConfigRefusal = (refusal) => typeof refusal?.message === "string" && refusal.message.includes("the config hash changed: ");

// Whether every config pin of a record (a ledger or a unit) reaches the files as they stand by known changes.
const settles = (pins, current, known) =>
  pins !== null && pins !== undefined && typeof pins.configHash === "string" && known(T, pins.configHash, current[T]) && (pins.gitConfigHash === undefined || known(G, pins.gitConfigHash, current[G]));

// The record pinned on the files as they stand; a test-config move is recorded as an acceptance at seq, as the human's
// Accept records it. A record that pinned no git-config is left without one.
function repinned(pins, current, seq) {
  const test = pins.configHash === current[T] ? {} : { configHash: current[T], configAcceptances: [...(pins.configAcceptances ?? []), { oldHash: pins.configHash, newHash: current[T], seq }] };
  const git = pins.gitConfigHash === undefined || pins.gitConfigHash === current[G] ? {} : { gitConfigHash: current[G] };
  return { ...pins, ...test, ...git };
}

// A run (its ledger, its unit, its kept refusal) settled on the config files as they stand, when every change since its
// pins is known: each pin moves to the file as it stands, the config-changed wait clears, and a kept config hash refusal
// goes. Pure: current is { file: its hash }, known(file, pinned, current) the record's rule. An unknown change (a hand
// edit) leaves everything as it is. Returns { ledger, unit } (null where nothing changes) and clearRefusal.
export function settleKnownConfig({ ledger, unit, refusal, current, known }) {
  const seq = typeof ledger?.seq === "number" ? ledger.seq + 1 : 0;
  const nextLedger = settles(ledger, current, known) ? { ...repinned(ledger, current, seq), ...(ledger.needsHuman?.gate === "config-changed" ? { needsHuman: null } : {}) } : null;
  const nextUnit = settles(unit, current, known) ? repinned(unit, current, seq) : null;
  const changed = (before, after) => after !== null && !same(before, after);
  return {
    ledger: changed(ledger, nextLedger) ? nextLedger : null,
    unit: changed(unit, nextUnit) ? nextUnit : null,
    clearRefusal: isConfigRefusal(refusal) && settles(ledger ?? unit, current, known),
  };
}
