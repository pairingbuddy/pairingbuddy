// Pure D18 base-status rule behind `pb unit status`. No I/O: the caller fetches and passes everything in.
function rebaseRecipe({ remote, base, from, branch }) {
  return [
    "Run pb unit rebase: it rebases the unit's branch onto the new base and reconciles. Or, by hand:",
    `git rebase --onto ${remote}/${base} ${from} ${branch}`,
    "If the branch was already pushed, the force push is yours to do.",
    "Then run pb unit status again.",
  ].join("\n");
}

export class UnitStatusRefused extends Error {}

export function refuse(reason) {
  throw new UnitStatusRefused(`${reason}, so a human decides what happens to this unit.`);
}

export function unitStatus({ unit, remote, baseTip, dependencyState, unstackedBase, unstackedTip, headContains }) {
  // A fix of a published pull request (pb unit fix) starts at the PR's own head (baseSha). The branch sits on its PR's
  // base at fixBase: when that base moves (the PR below it in a stack changed), the whole branch is rebased onto it.
  if (unit.fixOf) return fixStatus({ unit, remote, baseTip, headContains });
  if (unit.stackedOn) {
    if (dependencyState === "CLOSED") refuse(`${unit.stackedOn.unit}'s PR was closed without merging`);
    if (dependencyState !== "OPEN" && dependencyState !== "MERGED") {
      refuse(`${unit.stackedOn.unit}'s PR state is unknown (${String(dependencyState)})`);
    }
  }
  const from = unit.baseSha;
  const rebaseNeeded = (status, base, to) => ({
    status,
    base,
    from,
    to,
    recipe: rebaseRecipe({ remote, base, from, branch: unit.branch }),
  });
  if (dependencyState === "MERGED") {
    return headContains(unstackedTip)
      ? { status: "reconciled", base: unstackedBase, baseSha: unstackedTip, unstack: true }
      : rebaseNeeded("merged", unstackedBase, unstackedTip);
  }
  if (baseTip === null) {
    refuse(`${unit.base} is gone from the remote`);
  }
  if (baseTip === unit.baseSha) return { status: "current" };
  if (headContains(baseTip)) return { status: "reconciled", base: unit.base, baseSha: baseTip, unstack: false };
  return rebaseNeeded("moved", unit.base, baseTip);
}

// A fix unit recorded before fixBase existed, or whose base is gone, is left where it is, as before.
function fixStatus({ unit, remote, baseTip, headContains }) {
  if (typeof unit.fixBase !== "string" || baseTip === null || baseTip === unit.fixBase) return { status: "current" };
  if (headContains(baseTip)) return { status: "reconciled", base: unit.base, fixBase: baseTip, fixRebased: true, unstack: false };
  return { status: "moved", base: unit.base, from: unit.fixBase, to: baseTip, recipe: rebaseRecipe({ remote, base: unit.base, from: unit.fixBase, branch: unit.branch }) };
}
