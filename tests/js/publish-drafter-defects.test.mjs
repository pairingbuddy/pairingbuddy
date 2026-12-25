// Scenario: a code defect the pull request drafter names goes on pb's fix path, the one a review finding takes. The
// drafter's defects (each refuted or upheld by its own refuter in the pr-draft stage) hold G:publish while one stands: under
// auto pb gate eval queues the rework itself and ends the publish run; with a human present G:publish shows them and offers
// the rework first. Past the rework limits they are notes for the human's review, so the draft is written again with them.
// Driven through the real CLI in a temp repo (publishRepo in publish-fixture.mjs).
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { chainOf, ledgerKeyOf, readReworkLedger, recordReworkRound } from "../../shared-node/rework-ledger.mjs";
import { DRAFT_KEY, GATE, evalGate, publishRepo, readUnitRecord } from "./publish-fixture.mjs";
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

  test("past the rework ceiling the defect is a note for the human's review, and the draft is written again with it", () => {
    const built = autoUnit();
    withDefects(built, [DEFECT], { "drafter-1": "survives" });
    const unit = readUnitRecord(built.repo);
    for (let n = 1; n <= 5; n++) recordReworkRound(built.repo.dir, unit, { round: { task: `Rework ${n}`, kind: "rework", agents: 1, findings: [], sent: [] } });

    const redone = evalGate(built.repo);

    assert.equal(redone.result, "redraft", JSON.stringify(redone));
    const notes = readUnitRecord(built.repo).questions.filter(({ kind }) => kind === "note");
    assert.equal(notes.length, 1);
    assert.match(notes[0].note, /rework limit/);
    assert.match(notes[0].note, /shared inbox/);
    assert.equal(Object.hasOwn(built.repo.ledger().gates, GATE), false, "G:publish did not pass on the old draft");
    assert.equal(built.repo.ledger().stages.find(({ name }) => name === "pr-draft")?.status, "redo", "the draft is written again, with the note");
    const { entries } = chainOf(readReworkLedger(built.repo.dir), ledgerKeyOf(unit));
    assert.deepEqual(entries.at(-1).sent, [], "the defect is known as left, so the next draft's saying of it holds nothing");
  });
});
