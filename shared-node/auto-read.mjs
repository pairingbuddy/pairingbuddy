// The run as a session with no human reads it: the run's own next action under auto (shared-node/next-action.mjs), plus the
// two places a run has no ledger to say it: a unit open between tasks, and the step after a publish (the plan's next unit).
// The Stop hook and the PreToolUse gate both read it here, so AskUserQuestion is denied exactly where a turn end is blocked.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { readRun, UNIT_WITH_NO_RUN } from "./next-action.mjs";
import { nextUnitStep, unitPlanStops } from "./next-unit.mjs";
import { pausedOver } from "./auto-route.mjs";
import { readPause } from "./pause.mjs";
import { driftOver } from "./build-drift.mjs";
import { readDriftMarker } from "./session-build.mjs";

// A unit open with no run: with no human, the session is told to go on with the next task's run. Where the unit's plan
// stops (a [HUMAN] task, the plan done), the stop is pb's and the session reports it: nothing is told.
function withUnitOnly(run, root) {
  const unitPath = join(root, ".pairingbuddy", "run", "unit.json");
  if (run.action !== null || !existsSync(unitPath)) return run;
  if (unitPlanStops(root, JSON.parse(readFileSync(unitPath, "utf8")))) return run;
  return { ...run, taskDir: join(root, ".pairingbuddy", "run"), action: UNIT_WITH_NO_RUN, humanHolds: false, nothingCanGoOn: false };
}

// After a publish no run and no unit are open: the session that published is told to open the plan's next unit.
function withNextUnit(run, root, sessionId) {
  if (run.action !== null) return run;
  const step = nextUnitStep(root, sessionId);
  if (step === null) return run;
  return { ...run, taskDir: join(root, ".pairingbuddy", "run"), action: step.action, humanHolds: step.holds, nothingCanGoOn: step.holds };
}

export function readAutoRun(pluginRoot, root, sessionId) {
  // The human's pause, and a session on another pb build, lie over the next unit too: nothing new opens while they stand.
  return driftOver(pausedOver(withNextUnit(withUnitOnly(readRun(pluginRoot, root, { auto: true }), root), root, sessionId), readPause(root)), readDriftMarker(root));
}

// Run on its own in a checkout (node shared-node/auto-read.mjs <plugin root>), it prints pb status --action's nothingCanGoOn.
if (process.argv[1]?.endsWith("/shared-node/auto-read.mjs")) process.stdout.write(`${readAutoRun(process.argv[2], process.cwd(), null).nothingCanGoOn === true}\n`);
