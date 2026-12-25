// Scenario: mistake-check-module. Pure module shared-node/mistake-check.mjs: normalizeApproach.
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeApproach } from "../../shared-node/mistake-check.mjs";

test("normalize-approach-collapses-case-and-punctuation", () => {
  const sut = normalizeApproach;

  assert.equal(sut("Extract  the helper!"), "extract the helper", "case, runs of spaces and punctuation collapse to single spaces");
  assert.equal(sut("Extract  the helper!"), sut("extract the helper"), "differently written approaches match");
  assert.equal(sut("  --Rename: foo_bar (v2)--  "), "rename foo bar v2", "every non-alphanumeric run becomes one space and the ends are trimmed");
  assert.equal(sut(null), "", "null gives an empty string");
  assert.equal(sut(undefined), "", "undefined gives an empty string");
});

test("normalize-approach-keeps-non-ascii-letters", () => {
  const sut = normalizeApproach;

  assert.equal(sut("Byt lösning"), "byt lösning", "non-ASCII letters stay part of the word");
  assert.equal(sut("Ändra åäö-fil 2"), "ändra åäö fil 2", "non-ASCII letters and digits stay while punctuation collapses to a space");
});
