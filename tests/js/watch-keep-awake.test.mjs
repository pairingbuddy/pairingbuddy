// Scenario: the watcher keeps the Mac awake itself while it runs. Placeholders: each one fails until its case is built.
import { test } from "node:test";
import assert from "node:assert/strict";

test("on macOS the watcher runs caffeinate -i while it runs and stops it at every end", () => {
  assert.fail("not implemented: caffeinate-on-macos-while-running");
});

test("off macOS no caffeinate is started and the watcher runs normally", () => {
  assert.fail("not implemented: no-caffeinate-elsewhere");
});
