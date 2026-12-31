// Scenario (pb gap 18): pb never takes a parked unit back up when the reason it parked is unchanged. A route pb takes a
// unit up on by its own judgement (send a publish out as a draft, answer a gate question under auto, settle a hold of its
// own, review files resolved by hand) is spent for the inputs it ran on: the unit's head, the base it holds and pb's build.
// Back parked on the same inputs, the same route would land the same way, so it waits; a moved base or a new pb build is a
// changed input and takes it up once more. Pure tests of the routes.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { takeUpInputs } from "../../shared-node/auto-route.mjs";
import { autoGateCause, autoPublishCause, mergeReviewCause, parkedRoute, settleCause } from "../../shared-node/parked-view.mjs";

const HEAD = "abc1234";
const BASE = "base111";
const BUILD = "build-1";
const DEFAULT = { mode: "default", source: "permission_mode" };

const publishEntry = (over = {}) => ({ id: "009-t12c1", unit: "T12c1", kind: "publish", head: HEAD, baseSha: BASE, ...over });
const publishLedger = () => ({ policy: DEFAULT, gates: {}, stop: null, needsHuman: { gate: "G:publish", reason: "the review left 4 real problems unfixed in the pull request text", seq: 13 } });
const typeEntry = (over = {}) => ({ id: "002-t8", unit: "T8", kind: "decision", head: HEAD, baseSha: BASE, ...over });
const typeLedger = () => ({ policy: DEFAULT, gates: {}, stop: null, needsHuman: { gate: "G:type", reason: "the classifier does not report certain", seq: 3 } });
const settleEntry = (over = {}) => ({ id: "003-x", unit: "X", kind: "decision", held: true, selfFault: true, failure: "pb task end refused", failureKey: "refused", offered: ["failure:refused"], head: HEAD, baseSha: BASE, ...over });
const settleLedger = () => ({ policy: DEFAULT, stop: null, needsHuman: null });
// A parked unit.json with a task whose full suite passed at its head: green work to publish.
const GREEN = { tasks: [{ title: "Task A", headSha: HEAD, fullSuite: { passed: true, head: HEAD } }] };

describe("the inputs a take-up ran on", () => {
  test("name the head, the base and pb's build, so a change in any one is a new key", () => {
    const key = takeUpInputs(publishEntry(), BUILD);

    assert.notEqual(takeUpInputs(publishEntry({ head: "def5678" }), BUILD), key);
    assert.notEqual(takeUpInputs(publishEntry({ baseSha: "base222" }), BUILD), key);
    assert.notEqual(takeUpInputs(publishEntry(), "build-2"), key);
    assert.equal(takeUpInputs(publishEntry(), BUILD), key, "the same inputs, the same key");
  });

  test("each route pb takes up on its own judgement is keyed by them", () => {
    const keyed = [
      [autoPublishCause(publishEntry(), BUILD), publishEntry()],
      [autoGateCause(typeEntry(), "G:type", BUILD), typeEntry()],
      [settleCause(settleEntry(), BUILD), settleEntry()],
      [mergeReviewCause(publishEntry(), BUILD), publishEntry()],
    ];
    for (const [cause, entry] of keyed) assert.ok(cause.endsWith(takeUpInputs(entry, BUILD)), cause);
  });
});

describe("a parked unit pb took up and that came back on the same inputs", () => {
  const routes = {
    "a publish sent out as a draft": { entry: publishEntry, ledger: publishLedger, cause: (entry) => autoPublishCause(entry, BUILD), route: "auto-publish" },
    "a gate question pb answers under auto": { entry: typeEntry, ledger: typeLedger, cause: (entry) => autoGateCause(entry, "G:type", BUILD), route: "auto-gate", then: { cause: (entry) => settleCause(entry, BUILD), route: "settle" } },
    "a hold of pb's own it settles": { entry: settleEntry, ledger: settleLedger, cause: (entry) => settleCause(entry, BUILD), route: "settle" },
  };
  for (const [what, { entry, ledger, cause, route, then }] of Object.entries(routes)) {
    test(`${what} waits: the same route would land the same way`, () => {
      const fresh = entry();
      assert.equal(parkedRoute(fresh, ledger(), { auto: true, unit: GREEN, build: BUILD })?.route, route, "taken up the first time");

      const back = { ...fresh, offered: [...(fresh.offered ?? []), cause(fresh)] };
      // Back the same from a gate pb answered, the unit is stuck: pb settles it once (progress rule 4), then it waits.
      const after = then === undefined ? back : { ...back, offered: [...back.offered, then.cause(back)] };
      if (then !== undefined) assert.equal(parkedRoute(back, ledger(), { auto: true, unit: GREEN, build: BUILD })?.route, then.route);

      assert.equal(parkedRoute(after, ledger(), { auto: true, unit: GREEN, build: BUILD }), null);
    });

    test(`${what} is taken up once more on a new pb build`, () => {
      const fresh = entry();
      const back = { ...fresh, offered: [...(fresh.offered ?? []), cause(fresh)] };

      assert.equal(parkedRoute(back, ledger(), { auto: true, unit: GREEN, build: "build-2" })?.route, route);
    });

    test(`${what} is taken up once more on a base it took in since`, () => {
      const fresh = entry();
      const back = { ...fresh, offered: [...(fresh.offered ?? []), cause(fresh)], baseSha: "base222" };

      assert.equal(parkedRoute(back, ledger(), { auto: true, unit: GREEN, build: BUILD })?.route, route);
    });
  }

  test("a mark an older pb left, keyed by the head alone, is no take-up on this build: T12c1 goes out once more", () => {
    const back = publishEntry({ offered: [`auto-publish:${HEAD}`] });

    assert.equal(parkedRoute(back, publishLedger(), { auto: true, unit: GREEN, build: BUILD })?.route, "auto-publish");
  });
});
