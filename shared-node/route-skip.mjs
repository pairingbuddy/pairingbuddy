// The session's way out of a wrong step (pb status --action --skip '<why>'). pb names one next step; when the session finds
// it wrong (state the human changed, a unit the plan no longer has, a step pb cannot take as it stands), it skips it with
// why: pb records the doubt for the human, sets aside what the step named as pb's own park on the inputs it was skipped on
// (auto-loop.mjs parkInputs), named again once they move, touches no commit or branch, and names the next step. The record
// is kept in run/skips.json, keyed by what was set aside (a parked unit, the open unit parked, a plan unit) and its inputs.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parkInputs } from "./auto-loop.mjs";
import { planFileOf } from "./plan-store.mjs";

export const SKIPS_FILE = "skips.json";
export const skipsPathOf = (root) => join(root, ".pairingbuddy", "run", SKIPS_FILE);

// The words every text that names a step to a session with no human gives for a step that is wrong.
export const SKIP_RULE = "A stop pb names is not a doubt: at a [HUMAN] task or a line only the human types, do not file a question about it, since a question there is answered by default and hides the stop. If pb's step is wrong (it names a unit the plan no longer has, state the human changed, or a step that cannot work in pb as it stands), do not stop and do not work around pb by hand: run pb status --action --skip '<why the named step is wrong>' (no single quote inside). pb sets that step aside without touching a commit or a branch, records it for the human to keep or reverse from /pb-questions, and names the next step: do that one. A gap in pb itself (a step that cannot work, a check or route pb lacks), not in the project, is reported with pb question add --pb-gap --text '<what is wrong in pb>' while you go on, never by ending the turn: it goes to pb's gaps record, never into the task as a decision. Never end the turn while anything can go on: end it only when pb status --action says nothing can go on.";

// The words they give for the one declaration of what work changes, which decides who does it (auto-route.mjs workRoute).
export const BEHAVIOUR_RULE = "Work that changes behaviour (a defect the review found, or behaviour the code lacks) is no doubt: declare it with pb question add --new-behaviour --text '<it>', adding --recommend '<the rework>' when you have one, and the build writes it test first.";

export function readSkips(root) {
  try {
    const skips = JSON.parse(readFileSync(skipsPathOf(root), "utf8"));
    return Array.isArray(skips) ? skips : [];
  } catch {
    return [];
  }
}

export const textSha =(text) => createHash("sha256").update(text).digest("hex");

export function planShaOf(root, plan) {
  try {
    return textSha(readFileSync(planFileOf(root, plan), "utf8"));
  } catch {
    return null;
  }
}

// The plan units the session set aside, while their plan and the inputs read as they did then: once the human edits the
// plan, or pb's build or the config moves, pb looks at the unit again.
const standingPlanSkips = (root) =>
  readSkips(root).filter(({ set, key }) => set?.kind === "plan-unit" && typeof set.plan === "string" && key === `plan-unit:${set.unit}:${parkInputs(root)}` && set.planSha === planShaOf(root, set.plan));

export const skippedPlanUnits = (root) => standingPlanSkips(root).map(({ set }) => set.unit);

// The plan of the newest plan unit still set aside, or undefined.
export const skippedPlanOf = (root) => standingPlanSkips(root).at(-1)?.set.plan;
