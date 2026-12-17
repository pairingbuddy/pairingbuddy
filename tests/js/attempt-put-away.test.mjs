// What an attempt's start puts away of what the run left uncommitted (shared-node/attempt-start.mjs attemptPutAway). Live,
// 2026-12-17: the intake attempt's start put away three workflow bundles a regenerate had rebuilt after the Mend's
// commit, which had missed them: the rebuild of committed sources was swept as if it were a refused try's edit.
import { test } from "node:test";
import assert from "node:assert/strict";

import { attemptPutAway } from "../../shared-node/attempt-start.mjs";

const isGenerated = (path) => path.startsWith("workflows/");

test("generated outputs alone are never put away: they are the generator's rebuild of what is committed", () => {
  assert.deepEqual(attemptPutAway({ changed: ["workflows/intake.js", "workflows/code-tdd.js"], isGenerated }), []);
});

test("outputs that came with a refused try's source edit go with it, so the tree matches its sources again", () => {
  assert.deepEqual(attemptPutAway({ changed: ["src/a.mjs", "workflows/intake.js"], isGenerated }), ["src/a.mjs", "workflows/intake.js"]);
});

test("while a Mend's resolution waits for pb's commit, nothing is put away: all of it is the Mend's", () => {
  assert.deepEqual(attemptPutAway({ changed: ["src/a.mjs", "workflows/intake.js"], isGenerated, mendPending: true }), []);
});

test("with no generator declared, every change the run left is put away, as before", () => {
  assert.deepEqual(attemptPutAway({ changed: ["src/a.mjs", "tests/a.mjs"] }), ["src/a.mjs", "tests/a.mjs"]);
});
