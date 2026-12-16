// Scenario: changelog-no-conflict-markers, changelog-keeps-both-sides. Checks that CHANGELOG.md has no conflict markers and one merged [Unreleased] section.
import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CHANGELOG = fileURLToPath(new URL("../../CHANGELOG.md", import.meta.url));
const changelogLines = () => readFileSync(CHANGELOG, "utf8").split(/\r?\n/);

test("no-start-marker", () => {
  const offending = changelogLines()
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => /^<{7}(\s|$)/.test(line));

  assert.deepEqual(
    offending,
    [],
    `CHANGELOG.md still has conflict start markers at lines: ${offending.map((o) => o.number).join(", ")}`,
  );
});

test("no-separator-marker", () => {
  const offending = changelogLines()
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => /^={7}\s*$/.test(line));

  assert.deepEqual(
    offending,
    [],
    `CHANGELOG.md still has conflict separator markers at lines: ${offending.map((o) => o.number).join(", ")}`,
  );
});

test("no-end-marker", () => {
  const offending = changelogLines()
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => /^>{7}(\s|$)/.test(line));

  assert.deepEqual(
    offending,
    [],
    `CHANGELOG.md still has conflict end markers at lines: ${offending.map((o) => o.number).join(", ")}`,
  );
});

test("single-unreleased-section", () => {
  const headings = changelogLines()
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => /^#{1,6}\s*\[Unreleased\]/i.test(line));

  assert.equal(
    headings.length,
    1,
    `CHANGELOG.md must have exactly one [Unreleased] heading, found ${headings.length} at lines: ${headings.map((h) => h.number).join(", ")}`,
  );

  const lines = changelogLines();
  const start = headings[0].number;
  const nextRelease = lines.findIndex((line, index) => index >= start && /^## /.test(line));
  const unreleased = lines
    .slice(start, nextRelease === -1 ? lines.length : nextRelease)
    .map((line, index) => ({ line: line.trim(), number: start + index + 1 }))
    .filter(({ line }) => line.startsWith("### "));
  const seen = new Map();
  for (const { line, number } of unreleased) {
    seen.set(line, [...(seen.get(line) ?? []), number]);
  }
  const stacked = [...seen].filter(([, numbers]) => numbers.length > 1);

  assert.deepEqual(
    stacked,
    [],
    `the [Unreleased] section must merge both sides, but these subsections are stacked: ${stacked.map(([name, numbers]) => `${name} at lines ${numbers.join(", ")}`).join("; ")}`,
  );
});

test("keeps-both-sides-bullets", () => {
  const text = changelogLines().join("\n");
  const bullets = [
    "`plan-requirements` and `plan-architecture` stages",
    "What waits for you is in your face.",
  ];

  for (const bullet of bullets) {
    assert.ok(text.includes(bullet), `CHANGELOG.md lost a bullet starting: ${bullet}`);
  }
});
