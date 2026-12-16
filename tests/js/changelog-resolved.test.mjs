// Scenario: changelog-no-conflict-markers, changelog-keeps-both-sides. Placeholders, RED until CHANGELOG.md is checked.
import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const notImplemented = (name) => assert.fail(`not implemented: ${name}`);

const CHANGELOG = fileURLToPath(new URL("../../CHANGELOG.md", import.meta.url));
const changelogLines = () => readFileSync(CHANGELOG, "utf8").split(/\r?\n/);

test("no-start-marker", () => {
  const offending = changelogLines()
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => line.startsWith("<<<<<<< "));

  assert.deepEqual(
    offending,
    [],
    `CHANGELOG.md still has conflict start markers at lines: ${offending.map((o) => o.number).join(", ")}`,
  );
});

test("no-separator-marker", () => {
  const offending = changelogLines()
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => line === "=======");

  assert.deepEqual(
    offending,
    [],
    `CHANGELOG.md still has conflict separator markers at lines: ${offending.map((o) => o.number).join(", ")}`,
  );
});

test("no-end-marker", () => {
  const offending = changelogLines()
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => line.startsWith(">>>>>>> "));

  assert.deepEqual(
    offending,
    [],
    `CHANGELOG.md still has conflict end markers at lines: ${offending.map((o) => o.number).join(", ")}`,
  );
});

test("single-unreleased-section", () => {
  notImplemented("CHANGELOG.md has exactly one [Unreleased] heading");
});
