// The one CHANGELOG.md conflict pb resolves itself (Keep a Changelog: each branch appends its entries under [Unreleased]),
// so a merge that only collides there needs no Mend task. Pure, with no imports.
//
// The rule: every conflict block lies under the [Unreleased] heading, and each side only added lines to what the merge
// base had there (the base's lines are kept in order on both sides, and neither side adds a release heading). Then each
// gap between the base's lines gets the unit's added lines first and the base branch's after them; a line the base branch
// added that the unit added in the same gap too is kept once. Anything else (a side that removed or reworded a line, a
// conflict in a released section, markers with no base section to tell additions from changes) is left marked.

const CHANGELOG = /(^|\/)changelog\.md$/i;
export const isChangelogPath = (path) => CHANGELOG.test(String(path ?? ""));

const OPEN = /^<<<<<<< /;
const BASE = /^\|\|\|\|\|\|\| /;
const SPLIT = /^=======$/;
const CLOSE = /^>>>>>>> /;
// A level-1 or level-2 heading: a section of its own, never an entry.
const SECTION = /^#{1,2}\s/;
const UNRELEASED = /^##\s+\[?unreleased\]?\s*$/i;

// The lines a side inserted before each base line, and after the last one, or null when the base's lines are not all
// kept, in order, on that side.
function gapsOf(base, side) {
  const gaps = [];
  let at = 0;
  for (const line of base) {
    const found = side.indexOf(line, at);
    if (found === -1) return null;
    gaps.push(side.slice(at, found));
    at = found + 1;
  }
  gaps.push(side.slice(at));
  return gaps;
}

// One block's lines kept from both sides, or null when a side did more than add lines.
function keptBoth({ ours, base, theirs }) {
  if ([...ours, ...theirs].some((line) => SECTION.test(line))) return null;
  const mine = gapsOf(base, ours);
  const others = gapsOf(base, theirs);
  if (mine === null || others === null) return null;
  return mine.flatMap((gap, i) => {
    const seen = new Set(gap.filter((line) => line.trim() !== ""));
    const added = others[i].filter((line) => line.trim() === "" || !seen.has(line));
    return [...gap, ...added, ...(i < base.length ? [base[i]] : [])];
  });
}

// The text with every conflict block resolved by the rule above, or null when any block is outside it (or there is none).
// The markers are git's diff3 style: <<<<<<< ours, ||||||| base, =======, >>>>>>> theirs.
export function keepBothChangelog(marked) {
  const out = [];
  let section = null;
  let block = null;
  let part = null;
  let blocks = 0;
  for (const line of String(marked).split("\n")) {
    if (block === null) {
      if (OPEN.test(line)) {
        block = { ours: [], base: [], theirs: [], section };
        part = "ours";
        continue;
      }
      if (SECTION.test(line)) section = line;
      out.push(line);
      continue;
    }
    if (part === "ours" && BASE.test(line)) part = "base";
    else if (part === "base" && SPLIT.test(line)) part = "theirs";
    else if (part === "theirs" && CLOSE.test(line)) {
      if (!UNRELEASED.test(block.section ?? "")) return null;
      const kept = keptBoth(block);
      if (kept === null) return null;
      out.push(...kept);
      blocks += 1;
      block = null;
    } else if (part === "ours" && SPLIT.test(line)) return null;
    else block[part].push(line);
  }
  return block === null && blocks > 0 ? out.join("\n") : null;
}

// Whether `merged`, a merge's committed text, is what the rule above makes of `marked`, git's diff3 merge of its two sides:
// the union of both sides' added lines over the merge base, as pb writes it. Such a file was resolved by pb, never by hand,
// so no review of the merge needs to read it (cli/pb.mjs withBaseMerges). False when the rule leaves anything marked.
export function isKeptBothChangelog(marked, merged) {
  const kept = keepBothChangelog(marked);
  return kept !== null && kept === String(merged);
}
