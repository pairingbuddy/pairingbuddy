// Publish takes the moving base in only when it must. Live, 2026-12-17: PR 159 went from Mend 2 to Mend 5, each publish
// merging a base that other PRs move several times an hour: 20 to 28 conflicted files and about an hour of stages per
// Mend. The rule: a base that merges cleanly and touches none of the unit's files stays out (what goes out is what was
// tested); one that must come in and would leave conflicts comes in at most once an hour and twice per publish, else the
// tested tree goes out and the pull request's own merge check decides.
import { test } from "node:test";
import assert from "node:assert/strict";

import { BASE_MENDS_PER_PUBLISH, BASE_MEND_GAP_MS, publishTakeIn } from "../../shared-node/publish-take-in.mjs";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const facts = (over = {}) => ({ conflicts: false, baseFiles: ["docs/other.md"], unitFiles: ["src/unit.mjs"], baseMends: [], now: NOW, ...over });

test("a base that merges cleanly and touches none of the unit's files stays out: the tested tree goes out", () => {
  assert.deepEqual(publishTakeIn(facts()).take, false);
  assert.equal(publishTakeIn(facts()).why, "clean");
});

test("a base that would conflict, or touches a file the unit changed, comes in", () => {
  assert.equal(publishTakeIn(facts({ conflicts: true })).take, true);
  assert.equal(publishTakeIn(facts({ baseFiles: ["src/unit.mjs"] })).take, true);
  assert.equal(publishTakeIn(facts({ conflicts: null })).take, true, "git could not tell: take it in");
});

test("a take-in that would leave conflicts runs at most once an hour and twice per publish; a clean one is never capped", () => {
  const recent = [{ at: ago(BASE_MEND_GAP_MS / 2) }];
  assert.equal(publishTakeIn(facts({ conflicts: true, baseMends: recent })).take, false);
  assert.equal(publishTakeIn(facts({ conflicts: true, baseMends: recent })).why, "capped");
  assert.equal(publishTakeIn(facts({ conflicts: true, baseMends: [{ at: ago(2 * BASE_MEND_GAP_MS) }] })).take, true, "an hour past the last: once more");
  const spent = Array.from({ length: BASE_MENDS_PER_PUBLISH }, () => ({ at: ago(3 * BASE_MEND_GAP_MS) }));
  assert.equal(publishTakeIn(facts({ conflicts: true, baseMends: spent })).take, false, "the cap per publish");
  assert.equal(publishTakeIn(facts({ conflicts: true, baseMends: [{}, {}] })).take, false, "a Mend recorded before pb kept its time still counts");
  assert.equal(publishTakeIn(facts({ baseFiles: ["src/unit.mjs"], baseMends: spent })).take, true, "a clean take-in leaves no Mend");
});

test("each answer says why in plain words", () => {
  assert.match(publishTakeIn(facts()).text, /merges cleanly/);
  assert.match(publishTakeIn(facts({ conflicts: true, baseMends: [{ at: ago(60_000) }] })).text, /merge check/);
});
