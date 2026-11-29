import { refuse } from "./unit-status.mjs";

// The first unused range commit with the same patch-id.
function findByPatchId(commit, range, used) {
  if (commit.patchId === null) return undefined;
  return range.find((candidate) => !used.has(candidate.sha) && candidate.patchId === commit.patchId);
}

// Pure remap of a unit's recorded commits onto the commits of a rebased range. No I/O. Returns { mapping, adopted }:
// a range commit no recorded commit matched was made by a human between runs, so it is adopted into the unit, in range order.
// foreignMerges are the range's merges that bring in more than the base; a merge of the base is a commit like any other.
export function remapCommits({ recorded, range, foreignMerges = [] }) {
  if (foreignMerges.length > 0) {
    refuse(`The unit's range has a merge of something other than its base (${foreignMerges.join(", ")}). Undo it (git reset --keep ${foreignMerges[0]}~1) and bring the work in as commits, or merge the base only`);
  }
  const mapping = {};
  const used = new Set();
  // Pass 1: a recorded sha still in the range maps to itself, before patch-id matching can take it.
  for (const commit of recorded) {
    if (range.some((candidate) => candidate.sha === commit.sha)) {
      used.add(commit.sha);
      mapping[commit.sha] = commit.sha;
    }
  }
  for (const commit of recorded) {
    if (commit.sha in mapping) continue;
    const match = findByPatchId(commit, range, used);
    if (!match) refuse(`The recorded commit ${commit.sha} has no match after the rebase (its change differs, or it was dropped). If you resolved conflicts while rebasing, go back (git reset --keep ORIG_HEAD) and merge the base instead`);
    used.add(match.sha);
    mapping[commit.sha] = match.sha;
  }
  // The recorded commits keep their order: one found before an earlier recorded one means the history was rewritten.
  // Two commits with the same change are interchangeable, so their order is not compared. Two that both kept their sha
  // were not rewritten: the record listed them out of order (a commit adopted late joins at the end).
  const positions = recorded.map(({ sha }) => range.findIndex((candidate) => candidate.sha === mapping[sha]));
  const sameChange = (a, b) => a.patchId !== null && a.patchId === b.patchId;
  const kept = ({ sha }) => mapping[sha] === sha;
  const outOfOrder = recorded.find((commit, i) => i > 0 && positions[i] < positions[i - 1] && !sameChange(commit, recorded[i - 1]) && !(kept(commit) && kept(recorded[i - 1])));
  if (outOfOrder) refuse(`The recorded commit ${outOfOrder.sha} is out of order after the rebase (the recorded history was rewritten)`);
  const adopted = range.filter((candidate) => !used.has(candidate.sha)).map(({ sha }) => sha);
  return { mapping, adopted };
}
