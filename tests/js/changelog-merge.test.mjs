// The rule pb resolves a CHANGELOG.md merge conflict by: both sides only added lines under [Unreleased], so the unit's
// added lines are kept first and the base's after them. Anything else is left marked for a Mend task.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isChangelogPath, isKeptBothChangelog, keepBothChangelog } from "../../shared-node/changelog-merge.mjs";

const block = ({ ours, base = [], theirs }) => ["<<<<<<< ours", ...ours, "||||||| base", ...base, "=======", ...theirs, ">>>>>>> theirs"];
const doc = (...lines) => lines.flat().join("\n");
const HEAD = ["# Changelog", "", "## [Unreleased]", "", "### Fixed", ""];
const TAIL = ["", "## [0.7.0] - 2026-01-01", "", "- Old entry."];

describe("keepBothChangelog", () => {
  test("two entries added at the same place under [Unreleased]: the unit's first, then the base's", () => {
    const marked = doc(HEAD, block({ ours: ["- Unit fix."], theirs: ["- Base fix."] }), TAIL);
    assert.equal(keepBothChangelog(marked), doc(HEAD, "- Unit fix.", "- Base fix.", TAIL));
  });

  test("insertions around kept base lines keep each base line once, with both sides' lines in each gap", () => {
    const marked = doc(HEAD, block({ base: ["- Shared."], ours: ["- U1.", "- Shared.", "- U2."], theirs: ["- Shared.", "- B2."] }), TAIL);
    assert.equal(keepBothChangelog(marked), doc(HEAD, "- U1.", "- Shared.", "- U2.", "- B2.", TAIL));
  });

  test("a line both sides added is kept once", () => {
    const marked = doc(HEAD, block({ ours: ["### Added", "", "- Unit."], theirs: ["### Added", "", "- Base."] }), TAIL);
    assert.equal(keepBothChangelog(marked), doc(HEAD, "### Added", "", "- Unit.", "", "- Base.", TAIL));
  });

  test("every conflict block in the file is resolved", () => {
    const marked = doc(HEAD, block({ ours: ["- U."], theirs: ["- B."] }), "", "### Added", "", block({ ours: ["- U2."], theirs: ["- B2."] }), TAIL);
    assert.equal(keepBothChangelog(marked), doc(HEAD, "- U.", "- B.", "", "### Added", "", "- U2.", "- B2.", TAIL));
  });

  test("a side that removed or changed a base line is not only adding: left marked", () => {
    const marked = doc(HEAD, block({ base: ["- Shared."], ours: ["- Shared, reworded."], theirs: ["- Shared.", "- B."] }), TAIL);
    assert.equal(keepBothChangelog(marked), null);
  });

  test("a conflict in a released section is left marked", () => {
    const marked = doc(HEAD, "- Kept.", "", "## [0.7.0] - 2026-01-01", "", block({ ours: ["- U."], theirs: ["- B."] }));
    assert.equal(keepBothChangelog(marked), null);
  });

  test("a side that adds a release heading is cutting a release, not adding entries: left marked", () => {
    const marked = doc(HEAD, block({ ours: ["- U.", "", "## [0.8.0] - 2026-02-01"], theirs: ["- B."] }), TAIL);
    assert.equal(keepBothChangelog(marked), null);
  });

  test("markers with no base section cannot show what each side added: left marked", () => {
    const marked = doc(HEAD, "<<<<<<< ours", "- U.", "=======", "- B.", ">>>>>>> theirs", TAIL);
    assert.equal(keepBothChangelog(marked), null);
  });

  test("an unclosed block is left marked", () => {
    assert.equal(keepBothChangelog(doc(HEAD, "<<<<<<< ours", "- U.", "||||||| base", "=======", "- B.")), null);
  });

  test("text with no conflict block is not a conflict to resolve", () => {
    assert.equal(keepBothChangelog(doc(HEAD, "- U.", TAIL)), null);
  });

  test("[Unreleased] is matched without its brackets and in any case", () => {
    const marked = doc("# Changelog", "", "## Unreleased", "", block({ ours: ["- U."], theirs: ["- B."] }));
    assert.equal(keepBothChangelog(marked), doc("# Changelog", "", "## Unreleased", "", "- U.", "- B."));
  });
});

describe("isChangelogPath", () => {
  test("CHANGELOG.md at the root or in a folder, in any case", () => {
    assert.equal(isChangelogPath("CHANGELOG.md"), true);
    assert.equal(isChangelogPath("packages/a/changelog.md"), true);
  });

  test("other files are not", () => {
    assert.equal(isChangelogPath("CHANGELOG.txt"), false);
    assert.equal(isChangelogPath("docs/OLD-CHANGELOG.md"), false);
    assert.equal(isChangelogPath("src/changelog.mjs"), false);
  });
});

// A base merge's CHANGELOG.md that pb's own rule made (each side only added lines under [Unreleased]) is pb's resolution,
// not one written by hand: the merged text is checked against the rule run again on git's diff3 merge of the two sides.
describe("isKeptBothChangelog", () => {
  const marked = doc(HEAD, block({ ours: ["- Unit fix."], theirs: ["- Base fix."] }), TAIL);

  test("the merged text is the union the rule makes: pb's", () => {
    assert.equal(isKeptBothChangelog(marked, doc(HEAD, "- Unit fix.", "- Base fix.", TAIL)), true);
  });

  test("a merged text the rule would not make (the base's entry dropped, or the sides swapped) is written by hand", () => {
    assert.equal(isKeptBothChangelog(marked, doc(HEAD, "- Unit fix.", TAIL)), false);
    assert.equal(isKeptBothChangelog(marked, doc(HEAD, "- Base fix.", "- Unit fix.", TAIL)), false);
  });

  test("a conflict outside the rule is never pb's, whatever the merged text", () => {
    const reworded = doc(HEAD, block({ base: ["- Old."], ours: ["- Old, reworded."], theirs: ["- Old.", "- B."] }), TAIL);
    assert.equal(isKeptBothChangelog(reworded, doc(HEAD, "- Old, reworded.", "- B.", TAIL)), false);
  });
});
