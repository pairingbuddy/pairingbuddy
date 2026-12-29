// The session's way out of a wrong step (pb status --action --skip '<why>'). pb names one next step; when the session finds
// it wrong (state the human changed, a unit the plan no longer has, a step pb cannot take as it stands), it skips it with
// why: pb records the doubt for the human, sets aside what the step named (a parked unit is held, the open unit is parked
// with a hold, a plan unit is set aside here), never touches a commit or a branch, and names the next step. The record is
// kept in run/skips.json, keyed by what was set aside and the state it was set aside on.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { planFileOf } from "./plan-store.mjs";

export const SKIPS_FILE = "skips.json";
export const skipsPathOf = (root) => join(root, ".pairingbuddy", "run", SKIPS_FILE);

// The words every text that names a step to a session with no human gives for a step that is wrong.
export const SKIP_RULE = "A stop pb names is not a doubt: at a [HUMAN] task or a line only the human types, do not file a question about it, since a question there is answered by default and hides the stop. If pb's step is wrong (it names a unit the plan no longer has, state the human changed, or a step that cannot work in pb as it stands), do not stop and do not work around pb by hand: run pb status --action --skip '<why the named step is wrong>' (no single quote inside). pb sets that step aside without touching a commit or a branch, records it for the human to keep or reverse from /pb-questions, and names the next step: do that one. A gap in pb itself (a step that cannot work, a check or route pb lacks), not in the project, is reported with pb question add --pb-gap --text '<what is wrong in pb>' while you go on, never by ending the turn: it goes to pb's gaps record, never into the task as a decision. Never end the turn while anything can go on: end it only when pb status --action says nothing can go on.";

// The words they give for a defect the review found in the code under build: work, not a doubt, so the session declares
// it (pb question add --defect) and pb answers with a rework that fixes it, never by going on as the task says.
export const DEFECT_DOUBT = "A defect the review found in the code being built is work, not a doubt: file it with pb question add --defect --text '<the defect>', and pb answers with a rework that fixes it.";

export function readSkips(root) {
  try {
    const skips = JSON.parse(readFileSync(skipsPathOf(root), "utf8"));
    return Array.isArray(skips) ? skips : [];
  } catch {
    return [];
  }
}

// The hold reason a skip gives a unit it sets aside, and whether a parked entry carries one.
export const SKIP_HOLD = "skipped: ";
export const skipHeld = (entry) => typeof entry?.hold?.reason === "string" && entry.hold.reason.startsWith(SKIP_HOLD);

export const textSha =(text) => createHash("sha256").update(text).digest("hex");

export function planShaOf(root, plan) {
  try {
    return textSha(readFileSync(planFileOf(root, plan), "utf8"));
  } catch {
    return null;
  }
}

// The plan units the session set aside, while their plan reads as it did then: once the human edits the plan, pb looks
// at the unit again.
const standingPlanSkips = (root) =>
  readSkips(root).filter(({ set }) => set?.kind === "plan-unit" && typeof set.unit === "string" && typeof set.plan === "string" && set.planSha === planShaOf(root, set.plan));

export const skippedPlanUnits = (root) => standingPlanSkips(root).map(({ set }) => set.unit);

// The plan of the newest plan unit still set aside, or undefined.
export const skippedPlanOf = (root) => standingPlanSkips(root).at(-1)?.set.plan;
