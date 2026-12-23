// Scenario: the watcher's exit code tells done from not done. The other non-zero cases are pinned by older tests
// that this task changes. Placeholders: each one fails until its case is built.
import { test } from "node:test";
import assert from "node:assert/strict";

test("watch exits zero when the run is finished with nothing parked and no open question", () => {
  assert.fail("not implemented: exit-zero-when-all-done");
});

test("watch reports time up and exits non-zero when the hours limit ends work left", () => {
  assert.fail("not implemented: exit-nonzero-when-time-up");
});
