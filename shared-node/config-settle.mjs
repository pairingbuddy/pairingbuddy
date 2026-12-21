// Every run of the repo, the open one and each parked one, settled on the config files as they stand when every change
// since its pins is known (config-known.mjs settleKnownConfig): its ledger and unit re-pin, the config-changed wait
// clears, and a kept config hash refusal goes, with the parked entry it held. pb status --action and pb unit switch run
// it, so an ask that waited only on a change made through pb clears without the human (live, 2026-12-16: two parked
// publish runs held on a config proposal the human had applied through pb).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isKnownConfig, settleKnownConfig } from "./config-known.mjs";
import { HUMAN_WAIT_FILE } from "./human-wait.mjs";
import { readLedger, updateLedger } from "./ledger.mjs";
import { parkedEntries, parkedRootOf, writeEntry } from "./parked.mjs";
import { configFileOf } from "./plan-store.mjs";

const hashOr = (path) => (existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : undefined);

const jsonOr = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

function writeJson(path, value) {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, path);
}

// One run, in runRoot (the repo's root, or a parked unit's own root); the repo root holds the config files and the record.
// Whether its kept refusal was cleared.
function settleRun(root, runRoot, current) {
  const run = join(runRoot, ".pairingbuddy", "run");
  const ledgerPath = join(run, "task", "ledger.json");
  const unitPath = join(run, "unit.json");
  const refusalPath = join(run, HUMAN_WAIT_FILE);
  const ledger = existsSync(ledgerPath) ? readLedger(ledgerPath) : null;
  const unit = jsonOr(unitPath);
  const known = (file, pinned, now) => isKnownConfig(root, file, pinned, now);
  const settled = settleKnownConfig({ ledger, unit, refusal: jsonOr(refusalPath), current, known });
  if (settled.ledger !== null) updateLedger(ledgerPath, (disk) => settleKnownConfig({ ledger: disk, unit: null, refusal: null, current, known }).ledger ?? disk);
  if (settled.unit !== null && Array.isArray(unit?.tasks)) writeJson(unitPath, settled.unit);
  if (settled.clearRefusal) rmSync(refusalPath, { force: true });
  return settled.clearRefusal;
}

// Never throws for one run: a run it cannot read stays as it stands, and its ask still names the way on.
export function settleKnownConfigs(root) {
  const current = { "test-config.json": hashOr(configFileOf(root, "test-config.json")), "git-config.json": hashOr(configFileOf(root, "git-config.json")) };
  if (current["test-config.json"] === undefined) return;
  const attempt = (work) => {
    try {
      return work();
    } catch {
      return false;
    }
  };
  attempt(() => settleRun(root, root, current));
  for (const entry of parkedEntries(root)) {
    // A parked unit held only by a kept refusal waits on nobody once that refusal goes: it is taken up as any other.
    if (attempt(() => settleRun(root, parkedRootOf(root, entry.id), current)) && entry.held === true) writeEntry(root, entry.id, () => ({ held: false }));
  }
}
