// Scenario: a code defect the pull request drafter names goes on pb's fix path, the one a review finding takes. The
// drafter's defects (each refuted or upheld by its own refuter in the pr-draft stage) hold G:publish while one stands: under
// auto pb gate eval queues the rework itself and ends the publish run; with a human present G:publish shows them and offers
// the rework first. Past the rework limits they are notes for the human's review: pb writes them into the draft's body
// itself and the gate is weighed on that draft, never drafted again for them.
// Driven through the real CLI in a temp repo (publishRepo in publish-fixture.mjs).
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { chainOf, ledgerKeyOf, readReworkLedger, recordReworkRound } from "../../shared-node/rework-ledger.mjs";
import { findingPrint } from "../../shared-node/rework-limits.mjs";
import { DRAFT_KEY, GATE, evalGate, lintOf, publishRepo, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, taskRecord } from "./publishable-unit-fixture.mjs";
import { recordedAnswer, runTap } from "./tap-fixture.mjs";

const LENS_RECORD = { "safety-net": { lenses: ["correctness"], status: "done" } };
const DEFECT = { file: "src/inbox.mjs", line: 12, what: "The hook takes the shared inbox before the open session can", why: "The hook runs first and empties it." };
const REWORK_FIRST = "rework first";

const artifact = (runDir, key) => join(runDir, "task", "artifacts", `${key}.json`);

// The draft the tap filed, now naming defects, and each refuter's verdict as the tap would have filed it.
function withDefects({ runDir }, defects, verdicts = {}) {
  const path = artifact(runDir, DRAFT_KEY);
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), drafter_notes: null, defects }));
  for (const [id, verdict] of Object.entries(verdicts)) {
    const key = `pr-draft.refuter.${id}.r1.a1`;
    writeFileSync(artifact(runDir, key), JSON.stringify({ pb_key: key, finding_id: id, verdict, reason: "checked", ambiguity: null, not_checked: null }));
  }
}

// A publish unit whose auto policy would pass G:publish but for the drafter's defects.
function autoUnit() {
  const built = publishRepo({ mode: "auto", coordination: null });
  changeUnit(built.repo, { tasks: [taskRecord(built.recorded.at(-1), { lenses: LENS_RECORD })] });
  return built;
}

describe("with a human present", () => {
  test("G:publish shows a defect its refuter upheld and offers the rework first", () => {
    const built = publishRepo();
    withDefects(built, [DEFECT], { "drafter-1": "survives" });

    const asked = evalGate(built.repo);

    assert.equal(asked.result, "needs-human");
    assert.match(asked.reason, /likely defect/);
    assert.equal(asked.question.options[0].label, REWORK_FIRST, "the rework is the first choice");
    assert.match(asked.question.question, /src\/inbox\.mjs:12/, "the defect is shown where it is");
  });

  test("a defect its refuter knocked down holds nothing and offers no rework", () => {
    const built = publishRepo();
    withDefects(built, [DEFECT], { "drafter-1": "refuted" });

    const asked = evalGate(built.repo);

    assert.ok(!asked.question.options.some(({ label }) => label === REWORK_FIRST));
    assert.doesNotMatch(asked.question.question, /src\/inbox\.mjs/);
  });

  test("the human's rework first queues the rework as their answer, and the publish run ends", () => {
    const built = publishRepo();
    withDefects(built, [DEFECT], { "drafter-1": "survives" });
    const { question } = evalGate(built.repo);

    runTap(built.repo, recordedAnswer(built.repo, question, REWORK_FIRST));
    const queued = evalGate(built.repo);

    assert.equal(queued.result, "rework-queued");
    const reworked = readUnitRecord(built.repo).questions.find(({ gate }) => gate === GATE);
    assert.equal(reworked.settled, "rework");
    assert.notEqual(reworked.answeredBy, "pb", "the human chose it");
    assert.equal(existsSync(join(built.runDir, "task")), false, "the idle publish run ended");
  });
});

describe("under auto", () => {
  test("a defect its refuter upheld queues a rework pb answers, records a publish round, and ends the publish run", () => {
    const built = autoUnit();
    withDefects(built, [DEFECT], { "drafter-1": "survives" });

    const queued = evalGate(built.repo);

    assert.equal(queued.result, "rework-queued", JSON.stringify(queued));
    assert.equal(queued.gate, GATE);
    const unit = readUnitRecord(built.repo);
    const reworked = unit.questions.find(({ gate }) => gate === GATE);
    assert.equal(reworked.answeredBy, "pb");
    assert.equal(reworked.settled, "rework");
    assert.match(reworked.answer, /hook runs first/, "the rework task carries why");
    assert.equal(existsSync(join(built.runDir, "task")), false, "the idle publish run ended, so the rework runs next");
    const { entries } = chainOf(readReworkLedger(built.repo.dir), ledgerKeyOf(unit));
    assert.equal(entries.at(-1).kind, "publish");
    assert.equal(entries.at(-1).sent.length, 1, "the round the ledger counts names what it sent");
  });

  test("with no refuter verdict the defect still stands", () => {
    const built = autoUnit();
    withDefects(built, [DEFECT]);

    assert.equal(evalGate(built.repo).result, "rework-queued");
  });

  test("a refuted defect does not hold the auto pass", () => {
    const built = autoUnit();
    withDefects(built, [DEFECT], { "drafter-1": "refuted" });

    assert.equal(evalGate(built.repo).result, "auto-pass");
  });

  test("past the rework ceiling an unrefuted defect is a note pb writes into the draft's body, and G:publish passes with no redraft", () => {
    const built = autoUnit();
    withDefects(built, [DEFECT]);
    const unit = readUnitRecord(built.repo);
    pastCeiling(built.repo.dir, unit);

    const passed = evalGate(built.repo);

    assert.equal(passed.result, "auto-pass", JSON.stringify(passed));
    const notes = readUnitRecord(built.repo).questions.filter(({ kind }) => kind === "note");
    assert.equal(notes.length, 1);
    assert.match(notes[0].note, /rework limit/);
    assert.match(notes[0].note, /shared inbox/);
    assert.equal(built.repo.ledger().gates[GATE]?.source, "auto", "G:publish passed on this draft");
    assert.notEqual(built.repo.ledger().stages.find(({ name }) => name === "pr-draft")?.status, "redo", "no draft is written again");
    assert.match(body(built), /shared inbox before the open session can \(src\/inbox\.mjs:12\)/, "the body lists the defect for review");
    assert.equal(lintOf(built.runDir).bodyHash, createHash("sha256").update(body(built)).digest("hex"), "the lint speaks for the body with the list");
    const { entries } = chainOf(readReworkLedger(built.repo.dir), ledgerKeyOf(unit));
    assert.deepEqual(entries.at(-1).sent, [], "the defect is known as left, so a later draft's saying of it holds nothing");
  });

  // Live (T15): past the limits each draft's drafter named a new set (3, then 2 different, then 1 different), and each set
  // sent the pull request to be drafted again. A publish run in that state passes on its current draft, listing them all.
  test("the live sequence past the limits ends on the draft it has: every defect so far in its body, no redraft", () => {
    const built = autoUnit();
    const unit = readUnitRecord(built.repo);
    pastCeiling(built.repo.dir, unit);
    const sets = [
      [defect("src/a.mjs", "The queue drops the oldest entry"), defect("src/b.mjs", "The cache key ignores the branch"), defect("src/c.mjs", "The log line names the wrong unit")],
      [defect("src/d.mjs", "The retry loop never backs off"), defect("src/e.mjs", "The lock file is never removed")],
    ];
    sets.forEach((set, n) => recordReworkRound(built.repo.dir, unit, { round: { task: `Publish check ${n + 1}`, kind: "publish", agents: 0, findings: set.map(print), sent: [] } }));
    withDefects(built, [defect("src/f.mjs", "The timer outlives the session")]);

    const passed = evalGate(built.repo);

    assert.equal(passed.result, "auto-pass", JSON.stringify(passed));
    assert.notEqual(built.repo.ledger().stages.find(({ name }) => name === "pr-draft")?.status, "redo", "no draft is written again");
    for (const what of ["oldest entry", "ignores the branch", "wrong unit", "never backs off", "never removed", "outlives the session"]) assert.match(body(built), new RegExp(what), `the body lists "${what}"`);
  });
});

// Live (T14, 2027-01-01): G:publish listed the drafter's two defects and offered their rework first; the unit was parked
// and switched back, and the next gate eval, weighing them past the limits, dropped both lines and the rework. What
// G:publish shows is read from the unit's records as they stand (progress rule 2), never from the run that raised them.
describe("the drafter's defects on the unit's record", () => {
  const two = () => [defect("src/orders.mjs", "The order total skips the discount"), defect("src/widget.mjs", "The widget count is read before it is saved")];

  test("parked and switched back, a new run whose draft names none still lists both defects an earlier publish left, and the human's rework first reworks both", () => {
    const built = publishRepo();
    const unit = readUnitRecord(built.repo);
    recordReworkRound(built.repo.dir, unit, { round: { task: "Publish check 1", kind: "publish", agents: 0, findings: two().map(print), sent: [] } });

    const asked = evalGate(built.repo);

    assert.equal(asked.question.options[0].label, REWORK_FIRST);
    assert.match(asked.question.question, /order total skips the discount/);
    assert.match(asked.question.question, /widget count is read before it is saved/);
    runTap(built.repo, recordedAnswer(built.repo, asked.question, REWORK_FIRST));
    const queued = evalGate(built.repo);
    assert.equal(queued.result, "rework-queued", JSON.stringify(queued));
    assert.equal(queued.defects, 2);
  });

  test("every defect the drafter reports that stands is in the draft's body, with a human present too", () => {
    const built = publishRepo();
    withDefects(built, two(), { "drafter-1": "survives" });

    evalGate(built.repo);

    assert.match(body(built), /order total skips the discount \(src\/orders\.mjs:3\)/);
    assert.match(body(built), /widget count is read before it is saved \(src\/widget\.mjs:3\)/);
  });
});

// Live (T12a, 2026-12-26): past the limits a defect its refuter upheld (a skill's workflow step no longer opens the unit
// and the run for a task outside a plan) went out as a likely defect, and nothing reworked it. A confirmed defect that
// breaks behaviour is no doubt: past the limits the confirmed ones get one more rework round together, once per unit.
describe("past the limits, a defect its refuter confirmed", () => {
  const BREAKS = { file: "skills/example/SKILL.md", line: 3, what: "The workflow step no longer opens the unit and the run", why: "Read from the diff." };

  test("gets one more rework round: pb settles it as a rework past the ceiling, and marks the round in the ledger", () => {
    const built = autoUnit();
    const unit = readUnitRecord(built.repo);
    pastCeiling(built.repo.dir, unit);
    withDefects(built, [BREAKS], { "drafter-1": "survives" });

    const queued = evalGate(built.repo);

    assert.equal(queued.result, "rework-queued", JSON.stringify(queued));
    const reworked = readUnitRecord(built.repo).questions.find(({ gate }) => gate === GATE);
    assert.equal(reworked.settled, "rework", "the ceiling makes room for this one round");
    assert.match(reworked.rework ?? "", /^Rework \d+ in /);
    const { entries } = chainOf(readReworkLedger(built.repo.dir), ledgerKeyOf(unit));
    assert.equal(entries.at(-1).confirmedRound, true, "the ledger keys the round, so it never comes again");
    assert.equal(entries.at(-1).sent.length, 1);
    assert.equal(existsSync(join(built.runDir, "task")), false, "the idle publish run ended, so the rework runs next");
  });

  test("after that round, the same defect again and a new suspect are notes, and the gate passes: no loop", () => {
    const built = autoUnit();
    const unit = readUnitRecord(built.repo);
    pastCeiling(built.repo.dir, unit);
    recordReworkRound(built.repo.dir, unit, { round: { task: "Publish check 1", kind: "publish", agents: 0, findings: [print(BREAKS)], sent: [print(BREAKS)], confirmedRound: true } });
    recordReworkRound(built.repo.dir, unit, { round: { task: "Rework 6", kind: "rework", agents: 1, findings: [], sent: [] } });
    const fresh = defect("src/g.mjs", "The timer outlives the session");
    withDefects(built, [BREAKS, fresh], { "drafter-1": "survives", "drafter-2": "survives" });

    const passed = evalGate(built.repo);

    assert.equal(passed.result, "auto-pass", JSON.stringify(passed));
    const notes = readUnitRecord(built.repo).questions.filter(({ kind }) => kind === "note");
    assert.equal(notes.length, 2, JSON.stringify(notes));
    assert.match(body(built), /no longer opens the unit/);
    assert.match(body(built), /outlives the session/);
  });
});

function pastCeiling(dir, unit) {
  for (let n = 1; n <= 5; n++) recordReworkRound(dir, unit, { round: { task: `Rework ${n}`, kind: "rework", agents: 1, findings: [], sent: [] } });
}
const defect = (file, what) => ({ file, line: 3, what, why: "Read from the diff." });
const print = ({ file, line, what, why }) => findingPrint({ title: what, claim: `${what}. Why: ${why}`, where: `${file}:${line}`, severity: "high", kind: "fix-here" });
const body = ({ runDir }) => readFileSync(join(runDir, "pr-body.md"), "utf8");
