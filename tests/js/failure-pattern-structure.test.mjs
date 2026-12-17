// Scenario: no path handles a failure its own way. The one failure pattern (shared-node/auto-route.mjs) classifies holds,
// routes them and owns every cap; stages and verbs only name a stop code (which the route table must know), and the hooks
// end or block a turn on the pattern's workCanMove. These checks read the sources, so a new stage, hook or verb that
// writes its own hold, its own cap or its own turn-end rule fails here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { HOLD_KINDS } from "../../shared-node/auto-route.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const PATTERN = join("shared-node", "auto-route.mjs");

const sources = () =>
  ["shared-node", "cli", "hooks", "workflows-src", "mod"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true }).map(String)
      .filter((f) => /\.(mjs|js|ts|tsx)$/.test(f) && !/\.test\.(mjs|tsx?)$/.test(f) && !f.includes("fixtures") && !f.includes("node_modules"))
      .map((f) => join(dir, f)));

const read = (file) => readFileSync(join(ROOT, file), "utf8");

// A hold is { kind, why }: built anywhere but the pattern, it is a failure classified on its own.
export function holdLiterals(text) {
  const kinds = HOLD_KINDS.map((kind) => kind.replace(/-/g, "\\-")).join("|");
  return [...text.matchAll(new RegExp(`kind: ["'](${kinds})["'],\\s*(?:code: [^,]+,\\s*)?why`, "g"))].map((m) => m[1]);
}

// A cap of the pattern compared anywhere but the pattern decides a retry or a loop on its own.
const CAPS = ["STAGE_TRIES", "PUBLISH_TRIES", "SUITE_MENDS", "SEND_BACKS", "MEND_ASKS", "PERMISSION_RETRIES", "FAILED_BLOCKS", "CONFLICT_TASKS", "AUTO_RETRIES", "LOOP_LIMIT", "STATUS_LOOP_LIMIT", "CYCLE_LIMIT", "CHAIN_CAP", "STAGE_SILENT_MS"];
export const capComparisons = (text) => [...text.matchAll(new RegExp(`(?:[<>]=?\\s*(?:\\d+\\s*\\*\\s*)?(?:${CAPS.join("|")})\\b)|(?:\\b(?:${CAPS.join("|")})\\s*[<>]=?)`, "g"))].map((m) => m[0]);

test("the scans find a hold and a cap comparison written outside the pattern", () => {
  assert.deepEqual(holdLiterals('return { kind: "crash", why: "x" }; { kind: "stop", code: c, why: w }; [{ kind: "unreadable" }]'), ["crash", "stop"]);
  assert.deepEqual(capComparisons("if (count > 2 * LOOP_LIMIT) x; if (n < AUTO_RETRIES) y; const m = STAGE_SILENT_MS / 60;"), ["> 2 * LOOP_LIMIT", "< AUTO_RETRIES"]);
});

test("no stage, hook, verb or view builds a hold outside the one failure pattern", () => {
  const found = sources().filter((file) => file !== PATTERN).flatMap((file) => holdLiterals(read(file)).map((kind) => `${file}: ${kind}`));
  assert.deepEqual(found, []);
});

test("no stage, hook, verb or view compares a retry, loop or liveness cap outside the one failure pattern", () => {
  const found = sources().filter((file) => file !== PATTERN).flatMap((file) => capComparisons(read(file)).map((cmp) => `${file}: ${cmp}`));
  assert.deepEqual(found, []);
});

test("the Stop hook and the gate decide 'work can move' by the pattern's rule, never by reading the hold themselves", () => {
  for (const hook of ["hooks/stop.mjs", "hooks/gate.mjs"]) {
    const text = read(hook);
    assert.match(text, /workCanMove/, `${hook} uses workCanMove`);
    assert.doesNotMatch(text, /\.humanHolds\b/, `${hook} reads no hold itself`);
  }
  assert.match(read("hooks/stop.mjs"), /autoTurnEnd/);
});

test("the run's hold is classified by the pattern's holdFrom, and routed by its autoDecide, in one place", () => {
  const users = (name) => sources().filter((file) => file !== PATTERN && new RegExp(`\\b${name}\\(`).test(read(file)));
  // movable.mjs reads a parked unit's hold through the same pattern, so the chooser and the run agree on it.
  assert.deepEqual(users("holdFrom"), ["shared-node/movable.mjs", "shared-node/next-action.mjs"]);
  assert.deepEqual(users("autoDecide"), ["shared-node/next-action.mjs"]);
});
