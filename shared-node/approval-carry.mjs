// What a G:publish approval binds: the unit's own change (changeId), never the commit HEAD is at. Live, 2026-12-17: a
// unit's approval lapsed when pb took in its base before publishing, cleanly, with the unit's own diff unchanged, and the
// human was asked to approve the same pull request again; overnight every base move cancelled every approval. Live,
// 2026-12-18: pb's own commit that rebuilds the generated files after a take-in (cli/pb.mjs rebuildAfterTakeIn) lapsed it
// too. What the human approves is the title, the body and the unit's own change: a merge of the base and a rebuild of the
// declared generators' outputs change none of them, so the change id leaves the outputs out. A green full suite on the
// HEAD that goes out (H3, shared-node/full-suite.mjs) covers what a base move can break. Title, body, labels,
// coordination, base and target are compared beside it (gates.mjs staleBindingReason).
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

import { declaredGenerators, isGeneratedOf } from "./generated-files.mjs";
import { remoteOf } from "./git-files.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

const short = (sha) => String(sha).slice(0, 7);

// Why an approval (or a question) that bound `was` does not hold for `now`, or null when the unit's change is the one
// it bound. Each is { headSha, changeId }. The one reader of an approval's binding to the work. Pure.
export function changeMoveReason(was, now) {
  if (typeof was?.changeId !== "string") return "the approval binds no change of the unit";
  if (was.changeId === now.changeId) return null;
  return `${was.headSha === now.headSha ? "" : `HEAD moved from ${short(was.headSha)} to ${short(now.headSha)}: `}the unit's own change is not the one approved`;
}

const gitOr = (root, args) => {
  try {
    return execFileSync("git", args, { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};

// The ref the unit's base is read from: the local branch when the unit stacks on a parked unit's local branch, else the
// remote-tracking ref, else a local branch of that name. Null when none exists.
export function baseRefOf(root, { base, stackedOn } = {}, remote = "origin") {
  if (typeof base !== "string" || base === "") return null;
  const refs = stackedOn?.local === true ? [`refs/heads/${base}`] : [`refs/remotes/${remote}/${base}`, `refs/heads/${base}`];
  return refs.find((ref) => gitOr(root, ["rev-parse", "--verify", "--quiet", ref]) !== null) ?? null;
}

// Why a fix unit's publish needs a human: the PR head git holds is not in the history of the unit's branch, so publishing
// force-pushes over it. Null when the push only adds commits, or git never saw the PR head. Read from git each time, never
// from a record of an earlier rebase (progress rule 2).
export function rewrittenBranch(root, unit) {
  if (typeof unit?.fixOf !== "string") return null;
  const prHead = gitOr(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remoteOf(root)}/${unit.branch}`]);
  if (prHead === null || gitOr(root, ["merge-base", "--is-ancestor", prHead, `refs/heads/${unit.branch}`]) !== null) return null;
  return `publishing ${unit.branch} force-pushes it over the PR head ${short(prHead)}, which its head no longer holds`;
}

// The unit's own change as one id a clean merge of the base leaves the same: the stable patch id of HEAD against where
// it meets its base, with no context lines, so neither line numbers nor the base's edits around the unit's lines count.
// The outputs of the generators the repo declares (git-config.json "generated") are left out: their sources are in it,
// and pb's rebuild of them after a take-in must not change it. With no base ref to meet, the commit the unit started from
// (baseSha) is where it meets it. "empty" for no change, null when git cannot tell.
export function changeIdOf(root, baseRef, baseSha = null) {
  const fork = baseRef === null ? baseSha : gitOr(root, ["merge-base", "HEAD", baseRef]);
  if (typeof fork !== "string" || fork === "") return null;
  const isGenerated = isGeneratedOf(declaredGenerators(root));
  const names = gitOr(root, ["-c", "core.quotePath=false", "diff", "--no-renames", "--name-only", "-z", fork, "HEAD"]);
  if (names === null) return null;
  const changed = names.split("\0").filter(Boolean);
  const own = changed.filter((file) => !isGenerated(file));
  if (own.length === 0) return "empty";
  const paths = own.length === changed.length ? [] : ["--", ...own];
  const diff = spawnSync("git", ["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--binary", "-U0", fork, "HEAD", ...paths], { cwd: unitGitCwd(root), maxBuffer: 256 * 1024 * 1024 });
  if (diff.status !== 0) return null;
  if (diff.stdout.length === 0) return "empty";
  const id = spawnSync("git", ["patch-id", "--stable"], { cwd: unitGitCwd(root), input: diff.stdout, encoding: "utf8" });
  const patchId = id.status === 0 ? id.stdout.trim().split(/\s+/)[0] : "";
  // A diff git gives no patch id for (only a mode change, say) is still bound, by its bytes.
  return patchId !== "" ? patchId : createHash("sha256").update(diff.stdout).digest("hex");
}
