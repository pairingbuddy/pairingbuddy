// No identical futile rerun: a stage that stopped on pb's own refusal (a check pb made of what the stage produced, never an
// agent's flake) fails the same way when nothing that feeds the stage changed since it started. pb then offers no other
// attempt and routes the stop to the human with its evidence, or to pb's own route once pb itself changes (auto-route.mjs
// retryOnNewBuild: a new pb build is a changed input). Live, 2026-12-17: a Mend's config change "changed nothing", and
// attempts 2 and 3 ran on the same inputs to the same refusal. Pure, with no imports but the stop codes, so the mod can
// load it; shared-node/stage-inputs.mjs reads the inputs, and the stage's start records them (gate-rules.mjs startStage).
import { CHECK_RED, COMMIT_PLAN_UNUSABLE, MISSING_ARTIFACT, NO_SELECTOR_TEMPLATE, PR_LABEL_MISSING } from "./stop-codes.mjs";

// The stops pb's own check writes on what the stage left: rerun on the same inputs, the same check refuses the same way.
// Tests red, a timeout, a step past its retries, a runner that did not start and a crash keep their reruns: an agent or
// the machine may do otherwise next time. A check red at a stage's start that pb could not mend (check-red) is raised only
// once the same check failed the same way, or pb's own mend left it red: on the same tree it fails the same way again.
export const PB_REFUSALS = [COMMIT_PLAN_UNUSABLE, MISSING_ARTIFACT, NO_SELECTOR_TEMPLATE, PR_LABEL_MISSING, CHECK_RED];

// What feeds a stage, each as a fingerprint string, with the words the human reads.
export const INPUT_NAMES = { task: "task text", head: "HEAD", tree: "working tree", build: "pb build", config: "config", guidance: "human guidance" };
export const INPUT_PARTS = Object.keys(INPUT_NAMES);

const complete = (inputs) => inputs !== null && typeof inputs === "object" && INPUT_PARTS.every((part) => typeof inputs[part] === "string" && inputs[part] !== "");

// stopRecord: the stop (its code, and the inputs as they stood when pb raised it, when it kept them: a stop raised after
// pb's own commit moved HEAD is judged from there); startedWith: the inputs recorded at the stage's start; now: the
// inputs as they stand. Returns { futile: false } or { futile: true, why }. Inputs not recorded or not read are never
// judged futile.
export function futileRerun({ stopRecord, startedWith, now }) {
  const base = complete(stopRecord?.inputs ?? null) ? stopRecord.inputs : startedWith;
  if (!PB_REFUSALS.includes(stopRecord?.code) || !complete(base) || !complete(now)) return { futile: false };
  if (INPUT_PARTS.some((part) => base[part] !== now[part])) return { futile: false };
  return { futile: true, why: `pb's own check refused it (${stopRecord.code}), and nothing that feeds the stage changed since it started (the same ${Object.values(INPUT_NAMES).join(", ")}), so another attempt would refuse the same way` };
}
