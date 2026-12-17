import { UnitStatusRefused, refuse } from "./unit-status.mjs";

// A recorded commit no commit of the rebased range matches. pb undoes the rebase and merges the base in instead when that
// is safe (undoesRebase); otherwise it is a refusal like any other.
export class UnmatchedCommit extends UnitStatusRefused {
  constructor(message, sha) {
    super(message);
    this.sha = sha;
  }
}

// The first unused range commit with the same patch-id.
function findByPatchId(commit, range, used) {
  if (commit.patchId === null) return undefined;
  return range.find((candidate) => !used.has(candidate.sha) && candidate.patchId === commit.patchId);
}

// Pure remap of a unit's recorded commits onto the commits of a rebased range. No I/O. Returns { mapping, adopted }:
// a range commit no recorded commit matched was made by a human between runs, so it is adopted into the unit, in range order.
// foreignMerges are the range's merges that bring in more than the base; a merge of the base is a commit like any other.
// mergeCommand is the merge that takes the base in instead, which pb then takes as it is (keptByMerge).
export function remapCommits({ recorded, range, foreignMerges = [], mergeCommand = "git merge <the base>" }) {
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
    if (!match) throw new UnmatchedCommit(`The recorded commit ${commit.sha} has no match after the rebase (its change differs, or it was dropped), and pb could not undo the rebase safely (the head before it is unknown or lacks a recorded commit, commits came after it, HEAD is off the unit's branch, or the tree is dirty). Go back (git reset --keep ORIG_HEAD, the head before the rebase), merge the base in instead (${mergeCommand}) and run pb unit status: it takes a merged base as it is, so a human decides what happens to this unit.`, commit.sha);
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

// Whether the base came in by a merge, not a rebase: HEAD still holds every recorded commit, so each keeps its sha and
// nothing is remapped. A rebase that rewrote any of them leaves one HEAD no longer holds.
export const keptByMerge = ({ recorded, headContains }) => recorded.every((sha) => headContains(sha));

// Whether pb undoes a rebase that left a recorded commit unmatched (UnmatchedCommit) and merges the base in instead: the
// head before the rebase (before, git's ORIG_HEAD) holds every recorded commit, the rebase replayed no more commits than
// that head had of its own (beforeOwn, headOwn: commits past the base, merges left out), so nothing was made after it,
// HEAD is on the unit's branch and the tree is clean. git reset --keep never touches uncommitted work, the replayed
// commits stay in the reflog, and nothing is pushed. Pure.
export const undoesRebase = ({ before, beforeHoldsRecorded, beforeOwn, headOwn, onBranch, clean }) =>
  typeof before === "string" && before !== "" && beforeHoldsRecorded && headOwn <= beforeOwn && onBranch && clean;
