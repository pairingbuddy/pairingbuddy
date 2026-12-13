// Scenario: auto-route. Under auto the session never ends a turn, waits or asks the human while any work can move. One
// pure rule decides what every hold becomes: a stop, a crash, a gate waiting on the human, a refusal, a loop. Each has an
// automatic route (rerun the stage, set the unit aside so the next one goes on), and only when nothing can go on does the
// run wait on the human, with one queue. A stop code or a hold with no route fails here, so a new one cannot slip in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { AUTO_CLEARS, HARD, HOLD_KINDS, HOLD_ROUTES, PARK, RETRY, STOP_ROUTES, autoDecide, routeOf } from "../../shared-node/auto-route.mjs";
import { STAGE_STOP_REASONS, STOP_CODES } from "../../shared-node/stop-codes.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

test("every stop code pb can write has an automatic route", () => {
  for (const code of STOP_CODES) assert.ok([RETRY, PARK, HARD].includes(STOP_ROUTES[code]), `${code} has a route`);
  assert.deepEqual(Object.keys(STOP_ROUTES).sort(), [...STOP_CODES].sort(), "the table holds exactly the stop codes");
});

test("every kind of hold has a route", () => {
  for (const kind of HOLD_KINDS) assert.ok([RETRY, PARK, HARD].includes(HOLD_ROUTES[kind]) || kind === "stop", `${kind} has a route`);
  assert.deepEqual(Object.keys(HOLD_ROUTES).sort(), [...HOLD_KINDS].filter((kind) => kind !== "stop").sort());
});

test("only the human's own word, a guard that is off, an unreadable run or their own changes hold the run outright", () => {
  const hard = [...Object.entries(STOP_ROUTES), ...Object.entries(HOLD_ROUTES)].filter(([, route]) => route === HARD).map(([name]) => name).sort();
  assert.deepEqual(hard, ["answered-stop", "gate-off", "human-stopped", "human-stopped-question", "own-changes", "unreadable"]);
});

// A stop code written anywhere in the CLI or the stage scripts is one the table knows.
test("every stop code the CLI and the stage scripts write is in the table", () => {
  const literals = new Set();
  const files = [join(ROOT, "cli", "pb.mjs"), ...readdirSync(join(ROOT, "shared-node")).filter((f) => f.endsWith(".mjs")).map((f) => join(ROOT, "shared-node", f))];
  for (const file of files) for (const [, code] of readFileSync(file, "utf8").matchAll(/\bcode: "([a-z][a-z-]*)"/g)) literals.add(code);
  for (const file of readdirSync(join(ROOT, "workflows-src", "shared")).map((f) => join(ROOT, "workflows-src", "shared", f))) {
    for (const [, reason] of readFileSync(file, "utf8").matchAll(/stage stop ([a-z][a-z-]*)/g)) literals.add(reason);
  }
  for (const code of literals) assert.ok(Object.hasOwn(STOP_ROUTES, code), `${code} is written by pb and has a route`);
  for (const reason of Object.keys(STAGE_STOP_REASONS)) assert.ok(Object.hasOwn(STOP_ROUTES, reason));
});

test("a stop pb can rerun is rerun, up to its cap, then the unit is set aside", () => {
  const hold = { kind: "stop", code: "step-failed", why: "a step failed" };
  assert.equal(routeOf(hold), RETRY);
  assert.equal(autoDecide({ hold, clears: 0, park: "park" }).do, "retry");
  assert.equal(autoDecide({ hold, clears: AUTO_CLEARS - 1, park: "park" }).do, "retry");
  assert.equal(autoDecide({ hold, clears: AUTO_CLEARS, park: "park" }).do, "park");
  assert.equal(autoDecide({ hold, clears: AUTO_CLEARS, park: null }).do, "wait");
});

test("a crash is cleared and the step runs again, like a stop pb can rerun", () => {
  assert.equal(routeOf({ kind: "crash" }), RETRY);
  assert.equal(autoDecide({ hold: { kind: "crash" }, clears: 0, park: null }).do, "retry");
});

test("a decision for the human sets the unit aside while other work can go on, and waits only when none can", () => {
  for (const hold of [{ kind: "gate", gate: "G:publish" }, { kind: "stop", code: "tests-red" }, { kind: "human-line" }, { kind: "refused" }, { kind: "loop" }, { kind: "answered-gate" }]) {
    assert.equal(routeOf(hold), PARK, JSON.stringify(hold));
    assert.equal(autoDecide({ hold, clears: 0, park: "park" }).do, "park");
    assert.equal(autoDecide({ hold, clears: 0, park: null }).do, "wait");
  }
});

test("a hard hold waits on the human whatever else could go on", () => {
  for (const hold of [{ kind: "stop", code: "human-stopped" }, { kind: "stop", code: "gate-off" }, { kind: "unreadable" }, { kind: "own-changes" }]) {
    assert.equal(autoDecide({ hold, clears: 0, park: "park" }).do, "wait", JSON.stringify(hold));
  }
});

test("the human's own uncommitted changes keep a unit from being set aside, so the run waits on them", () => {
  const decided = autoDecide({ hold: { kind: "gate", gate: "G:publish" }, clears: 0, park: "park", ownChanges: ["notes.txt"] });
  assert.equal(decided.do, "wait");
  assert.match(decided.why, /notes\.txt/);
});

test("no hold leaves the normal next action standing", () => {
  assert.equal(autoDecide({ hold: null, clears: 0, park: null }), null);
});
