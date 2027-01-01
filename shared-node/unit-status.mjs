// Pure D18 base-status rule behind `pb unit status`. No I/O: the caller fetches and passes everything in.
import { closedParentReason } from "./stack.mjs";

// The way on for a base to take in, by the way it comes in (auto-route.mjs takeInWay): a branch pushed, holding a base
// merge or with a commit of its own is never rebased, so its recipe is a merge.
function takeInRecipe({ remote, base, from, branch, way }) {
  if (way === "merge") {
    return [
      "The branch was pushed, holds a base merge or has commits of its own, so the base comes in by a merge, never a rebase. Run pb unit status once no stage is running, the unit's branch is checked out and the tree is clean: it merges the base in and reconciles. Or, by hand:",
      `git merge --no-edit ${remote}/${base}`,
      "Then run pb unit status again.",
    ].join("\n");
  }
  return [
    "Run pb unit rebase: it rebases the unit's branch onto the new base and reconciles. Or, by hand:",
    `git rebase --onto ${remote}/${base} ${from} ${branch}`,
    "Then run pb unit status again.",
  ].join("\n");
}

export class UnitStatusRefused extends Error {}

export function refuse(reason) {
  throw new UnitStatusRefused(`${reason}, so a human decides what happens to this unit.`);
}

// Current while the base's tip is where the unit left it (from); taken in once HEAD holds the tip and the tip holds what
// HEAD keeps of from (baseContains); else moved (a base fallen back past from, its unit dropped, too): from..HEAD moves.
const baseStanding = ({ baseTip, from, headContains, baseContains }) => (baseTip === from ? "current" : headContains(baseTip) && baseContains(from) ? "reconciled" : "moved");

// way: how a moved base comes in (auto-route.mjs takeInWay), "rebase" when the caller does not say.
export function unitStatus({ unit, remote, baseTip, dependencyState, unstackedBase, unstackedTip, headContains, baseContains, way = "rebase" }) {
  // A fix of a published pull request (pb unit fix) starts at the PR's own head (baseSha). The branch sits on its PR's
  // base at fixBase: when that base moves (the PR below it in a stack changed), the whole branch is rebased onto it.
  if (unit.fixOf) return fixStatus({ unit, remote, baseTip, headContains, baseContains, way });
  if (unit.stackedOn) {
    const closed = closedParentReason(unit.stackedOn.unit, dependencyState);
    if (closed !== null) refuse(closed);
    // A state gh did not give is read again at the next status: the unit stays where it is for now.
    if (dependencyState !== "OPEN" && dependencyState !== "MERGED") return { status: "current" };
  }
  const from = unit.baseSha;
  const rebaseNeeded = (status, base, to) => ({
    status,
    base,
    from,
    to,
    recipe: takeInRecipe({ remote, base, from, branch: unit.branch, way }),
  });
  if (dependencyState === "MERGED") {
    return headContains(unstackedTip)
      ? { status: "reconciled", base: unstackedBase, baseSha: unstackedTip, unstack: true }
      : rebaseNeeded("merged", unstackedBase, unstackedTip);
  }
  if (baseTip === null) refuse(`${unit.base} is gone from the remote`);
  const standing = baseStanding({ baseTip, from, headContains, baseContains });
  if (standing !== "moved") return standing === "current" ? { status: "current" } : { status: "reconciled", base: unit.base, baseSha: baseTip, unstack: false };
  return rebaseNeeded("moved", unit.base, baseTip);
}

// A fix unit recorded before fixBase existed, or whose base is gone, is left where it is, as before.
function fixStatus({ unit, remote, baseTip, headContains, baseContains, way }) {
  const standing = typeof unit.fixBase !== "string" || baseTip === null ? "current" : baseStanding({ baseTip, from: unit.fixBase, headContains, baseContains });
  if (standing !== "moved") return standing === "current" ? { status: "current" } : { status: "reconciled", base: unit.base, fixBase: baseTip, fixRebased: true, unstack: false };
  return { status: "moved", base: unit.base, from: unit.fixBase, to: baseTip, recipe: takeInRecipe({ remote, base: unit.base, from: unit.fixBase, branch: unit.branch, way }) };
}
