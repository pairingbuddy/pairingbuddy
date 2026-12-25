// The stage a status action names, and the args the gate hands it as it starts (shared-node/stage-args.mjs), for tests that
// start a stage by hand: pb fills the args in, so the action names none.
import { join } from "node:path";

import { readLedger } from "../../shared-node/ledger.mjs";
import { stageArgs } from "../../shared-node/stage-args.mjs";
import { nextAttempt } from "../../shared-node/stage-graph.mjs";
import { ROOT } from "./gate-harness.mjs";

// The stage `pb status --action` says to start, or null.
export const namedStage = (action) => /pairingbuddy:(\S+) by name/.exec(action)?.[1] ?? null;

// The args a start of stage gets in root, as the gate marks it (the attempt it would mark).
export function startArgs(root, stage, pluginRoot = ROOT) {
  const ledger = readLedger(join(root, ".pairingbuddy", "run", "task", "ledger.json"));
  return stageArgs({ ...ledger, stage: { name: stage, attempt: nextAttempt(ledger, stage) } }, root, pluginRoot);
}

// The stage the action names and the args it starts with.
export function namedStart(action, root, pluginRoot = ROOT) {
  const stage = namedStage(action);
  return stage === null ? null : { stage, args: startArgs(root, stage, pluginRoot) };
}
