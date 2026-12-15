// Scenario: gate-order, rollback-without-commit (both plan stages). Placeholders, RED until the stages are built.
import { test } from "node:test";
import assert from "node:assert/strict";

const notImplemented = (name) => assert.fail(`not implemented: ${name}`);

test("requirements-gate-before-architecture", () => {
  notImplemented("requirements-gate-before-architecture");
});

test("architecture-gate-after-review", () => {
  notImplemented("architecture-gate-after-review");
});

test("stages-make-no-commit", () => {
  notImplemented("stages-make-no-commit");
});
