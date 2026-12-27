// Units held because the unit under them is not published wait on that root unit (live: one early unit stopped, four
// units stacked on it, directly or through each other, and each was held "until it is published" while nothing routed back
// to it). Under auto pb takes the root up: it retries it when something changed, and otherwise settles it, publishing its
// green part as a draft, even past a stop of its own. The units on it wait on it by name, never settled or published in
// vain, and once it is published they are taken up again.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { parkedRoute, settlesItself } from "../../shared-node/parked-view.mjs";

const HEAD = "a".repeat(40);
const AUTO = { mode: "auto", source: "permission_mode" };
const stopped = { policy: AUTO, stop: { code: "step-failed", reason: "step-failed: a step came back with nothing usable", why: "a step came back with nothing usable", seq: 9 }, needsHuman: null };
const root = { id: "001-u2", unit: "U2", kind: "decision", why: "its run stopped: a step came back with nothing usable", head: HEAD, pbBuild: "b1", offered: ["build:b2"] };

test("under auto a stopped root that units stack on, with no retry left, is settled by pb", () => {
  assert.equal(settlesItself(root, stopped, { auto: true, build: "b2", holdsUp: true }), true);
  assert.equal(parkedRoute(root, stopped, { auto: true, build: "b2", holdsUp: true })?.route, "settle");
});

test("a stopped unit nothing stacks on still waits for the human, as before", () => {
  assert.equal(settlesItself(root, stopped, { auto: true, build: "b2" }), false);
  assert.equal(parkedRoute(root, stopped, { auto: true, build: "b2" }), null);
});

test("a root is retried on a new pb build before pb settles it", () => {
  assert.equal(settlesItself(root, stopped, { auto: true, build: "b3", holdsUp: true }), false);
  assert.equal(parkedRoute(root, stopped, { auto: true, build: "b3", holdsUp: true })?.route, "new-build");
});

test("the human's own stop, a gate question, or a session with a human is never settled for a root", () => {
  const human = { ...stopped, stop: { code: "human-stopped", reason: "the human stopped it", seq: 3 } };
  const asked = { ...stopped, stop: null, needsHuman: { gate: "G:type", reason: "which type" } };
  assert.equal(settlesItself(root, human, { auto: true, build: "b2", holdsUp: true }), false);
  assert.equal(settlesItself(root, asked, { auto: true, build: "b2", holdsUp: true }), false);
  assert.equal(settlesItself(root, { ...stopped, policy: { mode: "default" } }, { build: "b2", holdsUp: true }), false);
});

test("a unit stacked on an unpublished unit is never settled: its publish would be refused, so it waits on the root by name", () => {
  const child = { id: "002-u3", unit: "U3", kind: "decision", held: true, selfFault: true, failure: "pb publish refused", failureKey: "refused:pr-draft", offered: ["failure:refused:pr-draft"], head: HEAD, stackedOn: { unit: "U2", branch: "u2", local: true } };
  const ledger = { policy: AUTO, stop: null, needsHuman: null };

  assert.equal(settlesItself(child, ledger, { auto: true, build: "b2", waitsOn: "U2" }), false);
  const route = parkedRoute(child, ledger, { auto: true, build: "b2", waitsOn: "U2" });
  assert.equal(route?.route, "waits-on-root");
  assert.match(route.why, /U2/);
});

test("a finished unit stacked on an unpublished unit is not sent out as a draft under auto", () => {
  const child = { id: "002-u3", unit: "U3", kind: "publish", head: HEAD, stackedOn: { unit: "U2", branch: "u2", local: true } };
  const ledger = { policy: AUTO, stop: null, needsHuman: { gate: "G:publish", reason: "approve" } };

  assert.equal(parkedRoute(child, ledger, { auto: true, build: "b2", waitsOn: "U2" })?.route, "waits-on-root");
});
