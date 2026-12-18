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

// both-sides-kept
test("changelog-keeps-both-sides", () => {
  const unreleased = repoFile("CHANGELOG.md").split(/^## \[(?!Unreleased)/m)[0];

  assert.match(
    unreleased,
    /`plan-sequence` writes `## Requirements` and `## Architecture` sections/,
    "the unit's plan-sequence entry is missing from Unreleased",
  );
  assert.match(
    unreleased,
    /`Depends on:` line/,
    "the base's Depends on entry is missing from Unreleased",
  );
  assert.match(
    unreleased,
    /`Adds:` line/,
    "the base's Adds line entry is missing from Unreleased",
  );
});

test("sequencing-tasks-test-keeps-both-sides", placeholder);
