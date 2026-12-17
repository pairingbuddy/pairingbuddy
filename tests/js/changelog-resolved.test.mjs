// CHANGELOG.md after the base merge of origin/feature/deterministic-workflows: no conflict marker left, and both sides' entries kept.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("CHANGELOG.md has no line that starts with a conflict marker", () => {
  const changelog = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");

  const markerLines = changelog
    .split("\n")
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => /^(<{7}|={7}|>{7})/.test(line));

  assert.deepEqual(markerLines, [], "CHANGELOG.md still has conflict marker lines");
});

test("CHANGELOG.md keeps one [Unreleased] section with both sides' entries", () => {
  const changelog = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");

  const unreleasedHeadings = changelog.split("\n").filter((line) => line.startsWith("## [Unreleased]"));
  const afterUnreleased = changelog.split("## [Unreleased]")[1] ?? "";
  const unreleasedSection = afterUnreleased.split(/^## \[/m)[0];

  assert.equal(unreleasedHeadings.length, 1, "CHANGELOG.md must have exactly one [Unreleased] heading");
  assert.match(
    unreleasedSection,
    /Python pseudocode and the TaskCreate hydration are gone/,
    "the unit's pseudocode entry is missing from [Unreleased]",
  );
  assert.match(
    unreleasedSection,
    /The chaos nights \(`tests\/js\/chaos\*\.test\.mjs`/,
    "the entry brought in from origin/feature/deterministic-workflows is missing from [Unreleased]",
  );
});

const originConflictEntries = [
  ["file forms", /A session can now propose a structured config value/],
  ["Mend type", /A Mend never asks the human for its type/],
  ["movable", /A parked unit named "can go on" is never parked again/],
  ["generated files", /Generated files are never mended by hand or by an agent/],
];

for (const [name, pattern] of originConflictEntries) {
  test(`CHANGELOG.md [Unreleased] keeps the origin entry on ${name}`, () => {
    const changelog = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
    const unreleasedSection = (changelog.split("## [Unreleased]")[1] ?? "").split(/^## \[/m)[0];

    assert.match(unreleasedSection, pattern, `the origin entry on ${name} is missing from [Unreleased]`);
  });
}
