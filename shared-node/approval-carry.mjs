// Whether a G:publish approval still stands once HEAD moved under it. Live, 2026-12-17: a unit's approval lapsed when pb
// took in its base before publishing, cleanly, with the unit's own diff unchanged, and the human was asked to approve the
// same pull request again; overnight every base move cancelled every approval. What the human approves is the title, the
// body and the unit's own change, not the commit: a clean merge of the base changes none of them. So an approval carries
// past a HEAD move only when every commit since the approved one is a clean merge of the base (no conflict, nothing
// resolved by hand, no other commit), the unit's change is the one approved (changeId) and the full suite passed on the
// new HEAD. Anything else lapses it, with the reason. Title, body, labels, coordination, base and target are compared as
// before (gates.mjs staleBindingReason), so a body redrafted after the merge still lapses it.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

import { suiteGreen } from "./baseline.mjs";
import { suiteAtHead } from "./full-suite.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

const short = (sha) => String(sha).slice(0, 7);

// Why HEAD's move from `was` to `now` lapses the approval, or null when it carries. changeWas and changeNow are the
// unit's change ids then and now; move is what the git between them holds: { clean, why, suiteGreen }, or null when it
// was not read (an approval bound before change ids were: the move lapses it, as it always did). Pure.
export function headMoveReason({ was, now, changeWas, changeNow, move }) {
  if (was === now) return null;
  const moved = `HEAD moved from ${short(was)} to ${short(now)}`;
  if (move === null || move === undefined || typeof changeWas !== "string") return moved;
  if (move.clean !== true) return `${moved}: ${move.why}`;
  if (changeWas !== changeNow) return `${moved}: the unit's own change is not the one approved`;
  if (move.suiteGreen !== true) return `${moved} by a clean merge of the base, and the full suite has not passed on ${short(now)}`;
  return null;
}

const gitOr = (root, args) => {
  try {
    return execFileSync("git", args, { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};

const holds = (root, sha, of) => gitOr(root, ["merge-base", "--is-ancestor", sha, of]) !== null;

// The ref the unit's base is read from: the local branch when the unit stacks on a parked unit's local branch, else the
// remote-tracking ref, else a local branch of that name. Null when none exists.
export function baseRefOf(root, { base, stackedOn } = {}, remote = "origin") {
  if (typeof base !== "string" || base === "") return null;
  const refs = stackedOn?.local === true ? [`refs/heads/${base}`] : [`refs/remotes/${remote}/${base}`, `refs/heads/${base}`];
  return refs.find((ref) => gitOr(root, ["rev-parse", "--verify", "--quiet", ref]) !== null) ?? null;
}

// The unit's own change as one id a clean merge of the base leaves the same: the stable patch id of HEAD against where
// it meets its base, with no context lines, so neither line numbers nor the base's edits around the unit's lines count.
// "empty" for no change, null when git cannot tell (no base ref, no common commit).
export function changeIdOf(root, baseRef) {
  if (baseRef === null) return null;
  const fork = gitOr(root, ["merge-base", "HEAD", baseRef]);
  if (fork === null || fork === "") return null;
  const diff = spawnSync("git", ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--binary", "-U0", fork, "HEAD"], { cwd: unitGitCwd(root), maxBuffer: 256 * 1024 * 1024 });
  if (diff.status !== 0) return null;
  if (diff.stdout.length === 0) return "empty";
  const id = spawnSync("git", ["patch-id", "--stable"], { cwd: unitGitCwd(root), input: diff.stdout, encoding: "utf8" });
  const patchId = id.status === 0 ? id.stdout.trim().split(/\s+/)[0] : "";
  // A diff git gives no patch id for (only a mode change, say) is still bound, by its bytes.
  return patchId !== "" ? patchId : createHash("sha256").update(diff.stdout).digest("hex");
}

// What git holds between the approved commit `was` and `now`, as headMoveReason reads it: whether every commit HEAD
// gained on its own line is a merge of the base git made by itself (none pb left conflicts in, none resolved or rebuilt
// by hand, none of another branch), and whether a full suite recorded at `now` passed. unit: the unit record (its
// mergeConflicts, its suites); runSuite: the run's own full suite.
export function headMoveOf(root, { was, now, unit, runSuite, baseRef }) {
  const suite = { suiteGreen: suiteGreen(suiteAtHead(unit, runSuite, now)) };
  if (!holds(root, was, now)) return { clean: false, why: `the approved commit ${short(was)} is no longer in the branch`, ...suite };
  const conflicted = new Set((unit?.mergeConflicts ?? []).map(({ sha }) => sha));
  const commits = (gitOr(root, ["rev-list", "--first-parent", "--reverse", `${was}..${now}`]) ?? "").split("\n").filter(Boolean);
  for (const sha of commits) {
    const parents = (gitOr(root, ["rev-list", "--parents", "-n", "1", sha]) ?? "").split(" ").slice(1);
    if (parents.length !== 2) return { clean: false, why: `a new commit ${short(sha)} came after the approval`, ...suite };
    if (baseRef === null || !holds(root, parents[1], baseRef)) return { clean: false, why: `the merge ${short(sha)} brought in something other than the base`, ...suite };
    if (conflicted.has(sha)) return { clean: false, why: `the base merge ${short(sha)} left conflicts for a Mend`, ...suite };
    const byHand = gitOr(root, ["log", "-1", "--remerge-diff", "--name-only", "--format=", sha]);
    if (byHand === null || byHand !== "") return { clean: false, why: `the base merge ${short(sha)} holds files not as git merged them${byHand ? `: ${byHand.split("\n").slice(0, 3).join(", ")}` : ""}`, ...suite };
  }
  return { clean: true, ...suite };
}
