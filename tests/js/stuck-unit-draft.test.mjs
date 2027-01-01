// Progress rule 4 (ARCHITECTURE.md): in auto, a stuck unit opens as a draft carrying its doubt. Genuinely stuck never
// stops the night: whatever holds the unit (a stop past its retries, a cap, a refusal no step gets past, a gate asking
// for something a draft can carry), pb keeps its green work, publishes it as a draft that names the doubt under "Likely
// defects left for review", and goes on, so units stacked on it can publish on top of it. Only steps that reach main,
// release, or are [HUMAN] tasks wait; a unit with no green commit stays parked with its doubt.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parkingStep } from "../../shared-node/parking.mjs";
import { parkedRoute, settlesItself, stepKey } from "../../shared-node/parked-view.mjs";
import { keptDoubts } from "../../shared-node/questions.mjs";
import { publishTask } from "../../shared-node/run-task.mjs";
import { evalGate, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, publishableUnit } from "./publishable-unit-fixture.mjs";

const HEAD = "a".repeat(40);
const AUTO = { mode: "auto", source: "permission_mode" };
const DEFAULT = { mode: "default", source: "constant" };
const stuck = { id: "001-u2", unit: "U2", kind: "decision", why: "its run stopped", head: HEAD, pbBuild: "b1", offered: ["build:b2"] };
const stopped = { policy: AUTO, stop: { code: "step-failed", reason: "step-failed: a step came back with nothing usable", seq: 9 }, needsHuman: null };
// Its parked unit.json: a task whose full suite passed at its head is green work to publish.
const unit = { tasks: [{ title: "Task A", headSha: HEAD, fullSuite: { passed: true, head: HEAD } }] };
const at = (over = {}) => ({ auto: true, build: "b2", unit, ...over });

describe("under auto every stuck unit is pb's to settle", () => {
  test("a stop past its retries, whatever stacks on it", () => {
    assert.equal(settlesItself(stuck, stopped, at()), true);
    assert.equal(parkedRoute(stuck, stopped, at())?.route, "settle");
  });

  test("a cap reached, kept as the parked unit's stop", () => {
    const capped = { ...stuck, stopRecord: { code: "attempt-cap", reason: "pb publish failed 3 times" } };
    assert.equal(settlesItself(capped, { policy: AUTO, stop: null, needsHuman: null }, at()), true);
  });

  test("a gate asking for something a draft can carry, once pb's own answer to it came back the same", () => {
    const asked = { policy: AUTO, stop: null, needsHuman: { gate: "G:task-end", reason: "asked" } };
    assert.equal(parkedRoute(stuck, asked, at())?.route, "auto-gate", "pb answers the gate itself first");
    const back = { ...stuck, offered: [...stuck.offered, stepKey("auto-gate", stuck, "b2")] };
    assert.equal(settlesItself(back, asked, at()), true);
    assert.equal(parkedRoute(back, asked, at())?.route, "settle");
  });

  // Live: pb task end refused the rework's fixes as unbacked, so no task ended at its commits, yet its own full suite passed.
  test("green work is the run's own green suite too, when no task of the unit ended", () => {
    const refused = { ...stopped, tests: { full: { passed: true, head: HEAD } } };
    assert.equal(settlesItself(stuck, refused, at({ unit: { tasks: [] } })), true);
  });

  test("a new pb build is tried before pb settles it", () => {
    assert.equal(settlesItself(stuck, stopped, at({ build: "b3" })), false);
  });
});

describe("what still waits for the human", () => {
  test("a unit with no green commit stays parked with its doubt", () => {
    assert.equal(settlesItself(stuck, stopped, at({ unit: { tasks: [] } })), false);
    assert.equal(settlesItself(stuck, stopped, at({ unit: { tasks: [{ title: "Task A", headSha: HEAD }] } })), false, "an ended task with no green suite recorded is no green work");
    assert.equal(parkedRoute(stuck, stopped, at({ unit: { tasks: [] } })), null);
  });

  test("the human's own stop", () => {
    assert.equal(settlesItself(stuck, { ...stopped, stop: { code: "human-stopped", reason: "the human stopped it", seq: 3 } }, at()), false);
  });

  test("a unit that reaches main or releases", () => {
    assert.equal(settlesItself(stuck, stopped, at({ promotes: true })), false);
  });

  test("a session with a human", () => {
    assert.equal(settlesItself(stuck, { ...stopped, policy: DEFAULT }, { build: "b2", unit }), false);
  });

  test("a unit stacked on a root not published yet waits on it by name: its publish would be refused", () => {
    assert.equal(settlesItself(stuck, stopped, at({ waitsOn: "U1" })), false);
    assert.equal(parkedRoute(stuck, stopped, at({ waitsOn: "U1" }))?.route, "waits-on-root");
    const finished = { id: "002-u3", unit: "U3", kind: "publish", head: HEAD, stackedOn: { unit: "U1", branch: "u1", local: true } };
    assert.equal(parkedRoute(finished, { policy: AUTO, stop: null, needsHuman: { gate: "G:publish", reason: "approve" } }, { auto: true, build: "b2", waitsOn: "U1" })?.route, "waits-on-root");
  });
});

describe("a stuck unit goes out before anything else moves", () => {
  const settling = { id: "001-u2", unit: "U2", kind: "decision", waiting: false, approved: false, needsWork: false, parent: null, settles: true, route: "settle" };

  test("a unit to settle is taken up before the plan's next unit, so units stacked on it can publish", () => {
    assert.deepEqual(parkingStep({ active: null, entries: [settling], planNext: { unit: "U5", chain: [] } }), { do: "switch", id: "001-u2" });
  });

  test("the open unit stuck with green work is set aside to settle even when nothing else is left", () => {
    const active = { unit: "U2", kind: "decision", busy: false, waiting: true, why: "its run stopped", approved: false, settles: true };
    assert.deepEqual(parkingStep({ active, entries: [], planNext: null }), { do: "park" });
  });

  test("with no green work to publish, nothing else left, it waits with its doubt", () => {
    const active = { unit: "U2", kind: "decision", busy: false, waiting: true, why: "its run stopped", approved: false, settles: false };
    assert.equal(parkingStep({ active, entries: [], planNext: null }), null);
  });
});

describe("the draft names the doubt for review", () => {
  const SETTLED = "In auto mode pb settled \"Export\" itself: its run stopped, and no retry brought anything new.";

  test("the settle's doubt is a line of the body's list of likely defects", () => {
    const unit = { questions: [{ gate: "G:publish", step: "pb unit switch", ambiguity: SETTLED, answer: "Publish the green work as a draft", answeredBy: "pb", settled: "keep" }, { gate: "G:publish", step: "review", ambiguity: "Another doubt" }] };
    assert.deepEqual(keptDoubts(unit), [{ gist: SETTLED }]);
  });

  test("under auto G:publish passes and the draft's body lists the settle's doubt under Likely defects left for review", () => {
    const unit = publishableUnit({ mode: "auto", approval: "none", coordination: null, tasks: [{ lenses: { "safety-net": { lenses: ["bugs"], findings: 0 } } }] });
    const record = readUnitRecord(unit.repo);
    changeUnit(unit.repo, { questions: [...(record.questions ?? []), { gate: "G:publish", task: "Task A", step: "pb unit switch", ambiguity: SETTLED, answer: "Publish the green work as a draft; the open part is left for the human", answeredBy: "pb", answeredAt: "2026-12-28T10:00:00.000Z" }] });

    const passed = evalGate(unit.repo);

    assert.equal(passed.result, "auto-pass", JSON.stringify(passed));
    const body = readFileSync(join(unit.repo.dir, ".pairingbuddy", "run", "pr-body.md"), "utf8");
    assert.match(body, /^## Likely defects left for review$/m);
    assert.ok(body.includes(`- ${SETTLED}`), body);
  });

  // Live: a correction to the body (it claimed a run the final checks did not pass) was settled as a rework, kept at the
  // rework ceiling, and the draft went out claiming it. A correction is text: the draft always carries it.
  test("a correction asked in the publish run is a line of the draft's body, whatever the rework ceiling", () => {
    const unit = publishableUnit({ mode: "auto", approval: "none", coordination: null, tasks: [{ lenses: { "safety-net": { lenses: ["bugs"], findings: 0 } } }] });
    const record = readUnitRecord(unit.repo);
    const correction = { gate: "session", task: publishTask(record, []).description, step: "the session", ambiguity: "The body claims the orders export runs end to end. Recommended: say the orders export is not wired yet", options: ["Do as recommended", "Leave it as it is"], act: { answer: "Do as recommended", does: "rework" }, keep: "Leave it as it is", answer: "Do as recommended: say the orders export is not wired yet", answeredBy: "pb", answeredAt: "2026-12-28T10:00:00.000Z", settled: "keep" };
    changeUnit(unit.repo, { questions: [...(record.questions ?? []), correction] });

    assert.equal(evalGate(unit.repo).result, "auto-pass");
    const body = readFileSync(join(unit.repo.dir, ".pairingbuddy", "run", "pr-body.md"), "utf8");
    assert.ok(body.includes("- In this description: say the orders export is not wired yet"), body);
  });
});
