// Scenario: the guards the old script gave still hold under the watcher. Placeholders: each one fails until its case is built.
import { test } from "node:test";
import assert from "node:assert/strict";

test("a whole watcher run from the entry point makes no git push and no gh call", () => {
  assert.fail("not implemented: no-push-outside-publish");
});

test("with the opt-in flag the session keeps ANTHROPIC_API_KEY", () => {
  assert.fail("not implemented: api-key-kept-on-opt-in");
});
