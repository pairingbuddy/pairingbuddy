// Scenarios: no-conflict-markers-left, both-sides-kept.
// Placeholders: each test fails until its check is written. Skips are not allowed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const placeholder = () => assert.fail("placeholder: not implemented");

const repoFile = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const markerLines = (text) =>
  text.split("\n").filter((line) => /^(<{7}|={7}$|>{7})/.test(line));

// no-conflict-markers-left
test("changelog-has-no-conflict-markers", () => {
  const markers = markerLines(repoFile("CHANGELOG.md"));

  assert.deepEqual(markers, [], "CHANGELOG.md still has conflict marker lines");
});
test("sequencing-tasks-test-has-no-conflict-markers", placeholder);

// both-sides-kept
test("changelog-keeps-both-sides", placeholder);
test("sequencing-tasks-test-keeps-both-sides", placeholder);
