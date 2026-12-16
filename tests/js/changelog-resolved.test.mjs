// Scenario: changelog-no-conflict-markers, changelog-keeps-both-sides. Placeholders, RED until CHANGELOG.md is checked.
import { test } from "node:test";
import assert from "node:assert/strict";

const notImplemented = (name) => assert.fail(`not implemented: ${name}`);

test("no-start-marker", () => {
  notImplemented("no line in CHANGELOG.md starts with <<<<<<< ");
});

test("no-separator-marker", () => {
  notImplemented("no line in CHANGELOG.md is exactly =======");
});

test("no-end-marker", () => {
  notImplemented("no line in CHANGELOG.md starts with >>>>>>> ");
});

test("single-unreleased-section", () => {
  notImplemented("CHANGELOG.md has exactly one [Unreleased] heading");
});
