// The one rule for what a name the session or the human gives names a unit by (shared-node/unit-names.mjs): its plan
// title, its parked id (also one it kept from before it was taken up or published), its branch, its pull request URL or
// number. Every verb that takes a unit reads names through it, so a unit parked, published or only planned answers to
// each of its names the same.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { unitCandidates, unitNamed } from "../../shared-node/unit-names.mjs";

const PR = "https://github.com/example/repo/pull/7";

describe("unitNamed", () => {
  const published = { unit: "First", branch: "feat/first", pr: PR };
  const parked = { unit: "Export", id: "002-export", branch: "chore/export" };
  const planned = { unit: "Later" };
  const candidates = [published, parked, planned];

  for (const [name, what] of [
    ["First", "its plan title"],
    ["feat/first", "its branch"],
    [PR, "its pull request URL"],
    ["7", "its pull request number"],
    ["#7", "its pull request number with a hash"],
    ["001-first", "a parked id it kept from before it was published"],
  ]) {
    test(`a published unit answers to ${what}`, () => {
      assert.deepEqual(unitNamed(name, candidates), { match: published });
    });
  }

  for (const [name, what] of [["Export", "its plan title"], ["002-export", "its parked id"], ["chore/export", "its branch"]]) {
    test(`a parked unit answers to ${what}`, () => {
      assert.deepEqual(unitNamed(name, candidates), { match: parked });
    });
  }

  test("a planned unit answers to its plan title", () => {
    assert.deepEqual(unitNamed("Later", candidates), { match: planned });
  });

  test("a name nothing answers to matches nothing", () => {
    assert.deepEqual(unitNamed("Nobody", candidates), { match: null });
    assert.deepEqual(unitNamed("8", candidates), { match: null });
  });

  test("a name two units answer to is ambiguous, never a guess", () => {
    const twins = [{ unit: "A", branch: "x" }, { unit: "x" }];
    assert.deepEqual(unitNamed("x", twins), { match: null, ambiguous: ["A", "x"] });
  });
});

describe("unitCandidates", () => {
  test("joins what the plan, the parked units, the drafts and the open unit know of each unit", () => {
    const got = unitCandidates({
      planUnits: [{ unit: "First", pr: PR }, { unit: "Second", pr: null }],
      parked: [{ id: "003-second", unit: "Second", branch: "feat/second" }],
      drafts: [{ unit: "First", url: PR, branch: "feat/first" }],
      open: { unit: "Third", branch: "feat/third" },
    });

    assert.deepEqual(got, [
      { unit: "First", pr: PR, branch: "feat/first" },
      { unit: "Second", id: "003-second", branch: "feat/second" },
      { unit: "Third", branch: "feat/third", open: true },
    ]);
  });

  test("a parked unit no plan names is still a candidate, under its branch when it has no name", () => {
    const got = unitCandidates({ planUnits: [], parked: [{ id: "004-fix-x", unit: null, branch: "fix/x" }], drafts: [], open: null });

    assert.deepEqual(got, [{ unit: "fix/x", id: "004-fix-x", branch: "fix/x" }]);
  });
});
