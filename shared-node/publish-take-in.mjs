// Whether publish takes the unit's moved base in first. Live, 2026-12-17: PR 159 went from Mend 2 to Mend 5, each publish
// merging a base that other PRs move several times an hour: 20 to 28 conflicted files and about an hour of stages per
// Mend. Publish takes the base in only when it must: when the merge would not be clean (git merge-tree), or the base's
// change touches a file the unit changed. Else what goes out is what was tested, and the pull request's own merge check
// judges the merge. A take-in that would leave conflicts for a Mend, from base movement alone, runs at most once an hour
// and BASE_MENDS_PER_PUBLISH times per publish; past that the tested tree goes out as it is. Whatever goes out was tested
// on the tree that goes out: a base not taken in changes nothing that is pushed. Pure.

export const BASE_MEND_GAP_MS = 60 * 60 * 1000;
export const BASE_MENDS_PER_PUBLISH = 2;

// facts: conflicts (true when the merge of the base would conflict, false when clean, null when git could not tell);
// baseFiles: the files the base changed since the unit's fork; unitFiles: the files the unit changed since it; baseMends:
// the base merges of this unit that left conflicts ({ at }: when, an ISO time, or none for one recorded before pb kept
// it); now: ms. Returns { take: true } or { take: false, why: "clean" | "capped", text }.
export function publishTakeIn({ conflicts, baseFiles = [], unitFiles = [], baseMends = [], now }) {
  const mine = new Set(unitFiles);
  const touched = baseFiles.filter((file) => mine.has(file));
  if (conflicts === false && touched.length === 0) return { take: false, why: "clean", text: "the base merges cleanly and touches none of the unit's files, so publish leaves it out and pushes what was tested; the pull request's own merge check judges the merge" };
  if (conflicts === false) return { take: true };
  const recent = baseMends.some(({ at } = {}) => typeof at === "string" && now - Date.parse(at) < BASE_MEND_GAP_MS);
  if (!recent && baseMends.length < BASE_MENDS_PER_PUBLISH) return { take: true };
  const cap = recent ? "a base merge left conflicts for a Mend less than an hour ago" : `${baseMends.length} base merges left conflicts for a Mend already, pb's cap per publish`;
  return { take: false, why: "capped", text: `the base would leave conflicts again and ${cap}, so publish pushes the tested tree without it; the pull request's own merge check decides whether it merges` };
}
