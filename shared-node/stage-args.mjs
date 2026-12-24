// The args a stage starts (or resumes) with, all from pb's own records: the attempt the ledger marked, this plugin's root,
// the ledger's task with the answers written into it (task-decision.mjs), and, for a stage that reads them before its
// first agent, the task type and the failing tests as pb works them out now; a design stage also gets the exploration its
// start named. The runner-return hook hands these to a stage's
// first call (workflows-src/shared/stage-steps.mjs pbStart), so whatever the session relayed is never what a stage reads. Node built-ins only.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { handedFailing } from "./existing-tests.mjs";
import { withoutFailing } from "./handoffs.mjs";
import { homesOf } from "./plan-store.mjs";
import { finalCheckText } from "./final-check-results.mjs";

// The stage that writes the pull request: it is told the final checks that ran (pb final-check run runs them before it).
const DRAFT_STAGE = "pr-draft";

// The stages that read the run's task type and failing tests before their first agent: the scenarios stage asks a bug fix
// for its family at once, and covers each failing test.
const TYPED_STAGES = new Set(["code-scenarios"]);

// The design stages build one pipeline for each exploration the design session records, by name.
function sessionExplorations(root) {
  const path = join(root, ".pairingbuddy", "design-ux", "session.json");
  if (!existsSync(path)) return [];
  return Object.keys(JSON.parse(readFileSync(path, "utf8")).explorations ?? {}).map((name) => ({ name }));
}

export function stageArgs(ledger, root, pluginRoot) {
  const { name: stage, attempt } = ledger.stage;
  const typed = TYPED_STAGES.has(stage);
  const failing = typed ? handedFailing(root, ledger) : [];
  const explorations = stage.startsWith("design-") ? sessionExplorations(root) : [];
  const homes = homesOf(root); // a linked worktree with no config of its own: the main checkout's files, for the agents
  return {
    attempt,
    pluginRoot,
    ...ledger.stage.exploration,
    task: { description: [withoutFailing(ledger.task), stage === DRAFT_STAGE ? finalCheckText(ledger) : ""].filter(Boolean).join("\n\n") },
    ...(Object.keys(homes).length === 0 ? {} : { homes }),
    ...(typed && typeof ledger.taskType === "string" && ledger.taskType !== "" ? { taskType: ledger.taskType } : {}),
    ...(failing.length === 0 ? {} : { failing }),
    ...(explorations.length === 0 ? {} : { explorations }),
    ...(ledger.routeBack === undefined ? {} : { routeBack: ledger.routeBack }),
  };
}
