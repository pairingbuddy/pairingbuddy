// Progress rule 0, keep going as far as you can, kept in one place: pb never names a step whose last attempt ended on the
// inputs it would run on now. Such a step is set aside: the stuck unit settles as a draft with its doubt (rule 4) and the
// next work is named. "Nothing can go on" is said only when every unit left waits on a line only the human types.
// Live, 2026-12-31: a unit's build stopped with nothing changed; pb parked it, named the same unit at once, pb unit switch
// cleared the stale stop, and status said park again: a loop while other units could have moved.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { parkingAction } from "../../shared-node/park-route.mjs";
import { entryFacts, parkedEntries, parkedLedgerPath, parkedRootOf, parkedUnitPath } from "../../shared-node/parked.mjs";
import { parkedWait, stepKey } from "../../shared-node/parked-view.mjs";
import { pbBuild } from "../../shared-node/pb-build.mjs";
import { HUMAN_STOPPED } from "../../shared-node/stop-codes.mjs";

const AUTO = { mode: "auto", source: "permission_mode" };
const HEAD = "abc1234abc1234abc1234abc1234abc1234abc12";
const GREEN = { tasks: [{ title: "Task A", headSha: HEAD, fullSuite: { passed: true, head: HEAD } }] };
const RED = { code: "tests-red", reason: "tests-red: the same tests still fail" };

const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
};

// A parked unit on its own root: its entry, its run's ledger and its unit.json.
function park(root, { id, unit, entry = {}, ledger = {}, unitFile = GREEN }) {
  writeJson(join(parkedRootOf(root, id), "parked.json"), { id, unit, kind: "decision", branch: `feat/${id}`, head: HEAD, baseSha: "base1", why: `its run stopped: ${RED.reason}`, ...entry });
  writeJson(parkedLedgerPath(root, id), { policy: AUTO, stop: null, needsHuman: null, ...ledger });
  writeJson(parkedUnitPath(root, id), unitFile);
}

// The step a take-up on route ran as, recorded on the entry: its last attempt ended on the inputs it holds now.
const endedOn = (route, entry) => [stepKey(route, { head: HEAD, baseSha: "base1", ...entry }, pbBuild())];

// The stuck unit of the live fault: pb cleared its stale stop when it took it up, and the run came back parked on the same
// inputs, its stop recorded once more.
const loopedOrders = { entry: { staleCleared: { code: "tests-red", at: HEAD, by: "pb" }, held: true, stopRecord: RED, offered: endedOn("stale-stop", {}) } };
// A unit stopped by the human's own stop: only the human's line moves it.
const humanStopped = { entry: { held: true }, ledger: { stop: { code: HUMAN_STOPPED, reason: "the human stopped it", seq: 1 } } };
// A unit pb set aside for another one: it waits on nobody.
const movable = { entry: { kind: "aside", why: null } };

const CASES = [
  { name: "a unit parked with an unchanged fingerprint settles with its doubt", units: { "001-orders": loopedOrders }, names: { id: "001-orders", route: "settle" } },
  { name: "of two units one stuck, the stuck one still settles first, never the step that ended here", units: { "001-orders": loopedOrders, "002-invoices": movable }, names: { id: "001-orders", route: "settle" } },
  { name: "a stuck unit with no green work stays aside and the other unit goes on", units: { "001-orders": { ...loopedOrders, unitFile: { tasks: [] } }, "002-invoices": movable }, names: { id: "002-invoices", route: "aside" } },
  { name: "a stale stop after a switch whose settle also ended here waits, and the other unit goes on", units: { "001-orders": { entry: { ...loopedOrders.entry, offered: [...endedOn("stale-stop", {}), ...endedOn("settle", {})] } }, "002-invoices": movable }, names: { id: "002-invoices", route: "aside" } },
  { name: "a human-only wait beside a movable unit: the movable one goes on", units: { "001-orders": humanStopped, "002-invoices": movable }, names: { id: "002-invoices", route: "aside" } },
  { name: "only a human-only wait left: nothing can go on", units: { "001-orders": humanStopped }, names: null },
];

for (const { name, units, names } of CASES) {
  test(`keep going (rule 0): ${name}`, () => {
    const root = mkdtempSync(join(tmpdir(), "pb-keep-going-"));
    for (const [id, unit] of Object.entries(units)) park(root, { id, unit: id.slice(4), ...unit });

    const step = parkingAction(root, null, null, { auto: true });
    const entries = parkedEntries(root);

    if (names === null) {
      assert.equal(step?.do, "wait", step?.action);
      for (const entry of entries) assert.notEqual(parkedWait(entry, { policy: AUTO, stop: null, needsHuman: null, ...units[entry.id].ledger }, { auto: true, build: pbBuild() }), null, `"nothing can go on" only while ${entry.id} waits on the human`);
      return;
    }
    assert.equal(step?.do, "switch", step?.action);
    assert.match(step.action, new RegExp(`unit switch ${names.id}\\b`), step.action);
    const taken = entries.find(({ id }) => id === names.id);
    const facts = entryFacts(root, taken, null, { auto: true });
    assert.equal(facts.route, names.route);
    assert.ok(!(taken.offered ?? []).includes(stepKey(facts.route, taken, pbBuild())), "the step named never ended on the inputs it runs on now");
  });
}
