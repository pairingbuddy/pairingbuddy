// Scenario: coverage-record. What a review of a subject in pieces read is one record, pieceCoverage, built from the
// reviewers' own pieces_read: the parts each reader was given, the retry of what a part skipped, and the pieces still
// unread after it. Every surface that shows review coverage (the workflow's review, the stage report, the pane, the HTML
// report) reads that record, so a first reader's "could not read the whole diff" never shows once its retry read the rest.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PIECE_STAGES, pieceCoverage, subjectPiecesAt } from "../../shared-node/lens-merge.mjs";
import { buildReport } from "../../shared-node/stage-run.mjs";
import { lensRound, lensLines } from "../../shared-node/lens-round.mjs";
import { renderReport } from "../../shared-node/report.mjs";
import { buildKey } from "../../shared-node/keys.mjs";
import { buildLabel } from "../../shared-node/labels.mjs";

const piecesOf = (n) => Array.from({ length: n }, (_, i) => `.pairingbuddy/run/subject/piece-${String(i + 1).padStart(2, "0")}.diff`);
const PIECES = piecesOf(6);
const STAGE = "code-safety-net";
const SKIPPED = "The diff is 1.3MB and could not be read whole, so I read only part of it.";
const finding = (claim) => ({ rule: "r", severity: "medium", kind: "fix-here", title: "t", claim, where: "shared-node/a.mjs:1" });
const lensReturn = (item, read, { notChecked = null, findings = [] } = {}) => ({
  pb_key: buildKey({ stage: STAGE, role: "lens", item, round: 1, attempt: 1 }),
  ambiguity: null,
  not_checked: notChecked,
  findings,
  pieces_read: read,
});

// The code lens on six pieces: part 1 reads 1-4 but skips 4, part 2 reads 5-6, and part 3 is part 1's retry on piece 4.
const healedReturns = (retryReads = [PIECES[3]]) => ({
  code: lensReturn("code", PIECES.slice(0, 3), { notChecked: SKIPPED }),
  "code-part2": lensReturn("code-part2", PIECES.slice(4), { findings: [finding("part two found this")] }),
  "code-part3": lensReturn("code-part3", retryReads, { notChecked: retryReads.length === 0 ? "I ran out of reads." : null }),
});

// ---------- the record itself ----------

test("the record names each part's pieces, the retry of a skipped piece, and nothing unread once the retry read it", () => {
  const returns = healedReturns();
  const coverage = pieceCoverage({ readers: ["code"], pieces: PIECES, resultOf: (name) => returns[name] });

  assert.deepEqual(coverage.parts.map(({ name, pieces }) => [name, pieces]), [["code", PIECES.slice(0, 4)], ["code-part2", PIECES.slice(4)], ["code-part3", [PIECES[3]]]]);
  assert.deepEqual(coverage.readers, [{ name: "code", unread: [] }]);
  assert.deepEqual(coverage.lines, []);
  assert.deepEqual(coverage.answered, ["code"], "the first part's own words about what it skipped are answered by its retry");
  assert.deepEqual(coverage.healed, ["code"]);
});

test("pieces still unread after the retry are named once, and the retry's own words are answered by that line", () => {
  const returns = healedReturns([]);
  const coverage = pieceCoverage({ readers: ["code"], pieces: PIECES, resultOf: (name) => returns[name] });

  assert.deepEqual(coverage.readers, [{ name: "code", unread: [PIECES[3]] }]);
  assert.deepEqual(coverage.lines, [`the code lens did not read ${PIECES[3]}, even when asked again`]);
  assert.deepEqual(coverage.answered.sort(), ["code", "code-part3"]);
  assert.deepEqual(coverage.healed, []);
});

test("a subject in one piece, or none, is one part per reader and no record lines", () => {
  for (const pieces of [[], piecesOf(1)]) {
    const coverage = pieceCoverage({ readers: ["code", "tests"], pieces, resultOf: () => ({ findings: [], pieces_read: pieces }) });
    assert.deepEqual(coverage.parts.map(({ name }) => name), ["code", "tests"]);
    assert.deepEqual(coverage.lines, []);
    assert.deepEqual(coverage.answered, []);
  }
});

test("the subject of a stage attempt is the last one pb snapshot recorded for it in the ledger", () => {
  const ledger = { subjects: [{ stage: STAGE, attempt: 1, pieces: piecesOf(2) }, { stage: STAGE, attempt: 2, pieces: PIECES }, { stage: "code-scenarios", attempt: 2, pieces: [] }] };
  assert.deepEqual(subjectPiecesAt(ledger, { name: STAGE, attempt: 2 }), PIECES);
  assert.deepEqual(subjectPiecesAt(ledger, { name: STAGE, attempt: 3 }), []);
  assert.deepEqual(subjectPiecesAt({}, { name: STAGE, attempt: 1 }), []);
});

// ---------- only a review that splits has pieces ----------

// Live, 2026-12-16 (T8a Rework 1): pb recorded the intake snapshot's pieces, the intake lens round read the subject as one,
// and the stage report counted classification-part2 onward as lenses that never returned, so G:type asked the human
// ("a lens is uncovered") on a plain rework. pb chose that split; the review never did.
const STAGE_SOURCES = new URL("../../workflows-src/stages/", import.meta.url);
const lensAttackCall = (source) => {
  const at = source.indexOf("lensAttack({");
  return at === -1 ? null : source.slice(at, source.indexOf("});", at));
};

test("the stages whose lens round reads pieces are exactly those whose workflow passes pb snapshot's pieces to it", () => {
  const passing = readdirSync(STAGE_SOURCES).filter((file) => file.endsWith(".mjs")).filter((file) => /\bpieces\b/.test(lensAttackCall(readFileSync(new URL(file, STAGE_SOURCES), "utf8")) ?? "")).map((file) => file.replace(/\.mjs$/, ""));
  assert.deepEqual([...passing].sort(), [...PIECE_STAGES].sort());
});

test("a stage whose review reads the subject as one has no pieces, even where a snapshot recorded them", () => {
  for (const stage of ["intake", "code-scenarios", "code-spike-document", "code-refactor-scope"]) {
    assert.deepEqual(subjectPiecesAt({ subjects: [{ stage, attempt: 1, pieces: piecesOf(9) }] }, { name: stage, attempt: 1 }), [], stage);
  }
});

test("stage report: intake's one classification return covers it, however many pieces a snapshot recorded", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-coverage-"));
  dirs.push(dir);
  const key = buildKey({ stage: "intake", role: "lens", item: "classification", round: 1, attempt: 1 });
  writeFileSync(join(dir, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: null, not_checked: null, findings: [] }));
  const ledger = { stage: { name: "intake", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: [], tests: {}, checkpoints: [], subjects: [{ stage: "intake", attempt: 1, pieces: piecesOf(69) }] };
  const report = buildReport(ledger, dir, { rows: [{ stage: "intake", lenses: [{ name: "classification" }], refute: "none" }] });
  assert.deepEqual(report.uncovered, []);
});

// ---------- the stage report ----------

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
const LENS_MAP = { rows: [{ stage: "safety-net", lenses: [{ name: "code" }], refute: "none", maxRefuters: 1, maxFindingsPerLens: 5 }] };
const reportOf = (returns, subjects) => {
  const dir = mkdtempSync(join(tmpdir(), "pb-coverage-"));
  dirs.push(dir);
  for (const value of Object.values(returns)) writeFileSync(join(dir, `${value.pb_key}.json`), JSON.stringify(value));
  const ledger = { stage: { name: STAGE, status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: [], tests: {}, checkpoints: [], ...(subjects === undefined ? {} : { subjects }) };
  return buildReport(ledger, dir, LENS_MAP);
};
const SUBJECTS = [{ stage: STAGE, attempt: 1, pieces: PIECES }];

test("stage report: a first reader's skipped-pieces note is gone once its retry read them", () => {
  const { notCovered } = reportOf(healedReturns(), SUBJECTS);
  assert.deepEqual(notCovered.filter((line) => line.includes(SKIPPED) || /did not read/.test(line)), [], JSON.stringify(notCovered));
});

test("stage report: pieces still unread are one line from the record, never the readers' raw notes", () => {
  const { notCovered } = reportOf(healedReturns([]), SUBJECTS);
  assert.deepEqual(notCovered.filter((line) => /did not read|could not check/.test(line)), [`the code lens did not read ${PIECES[3]}, even when asked again`]);
});

test("stage report: findings of every part count, as in the workflow", () => {
  const { survivors } = reportOf(healedReturns(), SUBJECTS);
  assert.deepEqual(survivors.map(({ claim }) => claim), ["part two found this"]);
});

test("stage report: with no subject in pieces a reader's note is shown as before", () => {
  const { notCovered } = reportOf({ code: lensReturn("code", [], { notChecked: "I did not run the suite." }) });
  assert.equal(notCovered.filter((line) => line.includes("I did not run the suite.")).length, 1, JSON.stringify(notCovered));
});

// ---------- the pane ----------

const spawnOf = (item) => ({ kind: "workflow_agent", name: buildLabel({ stage: STAGE, phase: null, role: "lens", item, round: 1 }), finished: true });
const callOf = (value) => ({ input: value });
const paneOf = (returns, { subjects = SUBJECTS, dropReturn = [] } = {}) => {
  const items = Object.keys(returns);
  const ledger = { v: 1, stage: { name: STAGE, status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: [], fixes: { rollbacks: [] }, stop: null, subjects };
  return lensRound({ ledger, spawns: items.map(spawnOf), calls: items.filter((item) => !dropReturn.includes(item)).map((item) => callOf(returns[item])) });
};

test("pane: a part whose return was lost reads as checked once its retry read its pieces", () => {
  // Its return was lost, so all four of its pieces went to the retry, which read them.
  const returns = healedReturns(PIECES.slice(0, 4));
  const round = paneOf(returns, { dropReturn: ["code"] });
  assert.deepEqual(round.lenses.filter(({ state }) => state === "uncovered"), [], JSON.stringify(round.lenses));
  assert.ok(!lensLines(round).some((line) => /could not check/.test(line)), JSON.stringify(lensLines(round)));
});

test("pane: a retry that left pieces unread reads as could not check", () => {
  const round = paneOf(healedReturns([]));
  assert.deepEqual(round.lenses.filter(({ state }) => state === "uncovered").map(({ id }) => id), ["code-part3"]);
});

// ---------- the HTML report ----------

const htmlOf = (returns) => renderReport({
  ledger: { v: 1, task: "a task", stage: { name: STAGE, status: "done", runId: "wf_1", attempt: 1, startedAt: "2026-12-10T10:00:00Z" }, stages: [], tests: {}, gates: {}, subjects: SUBJECTS },
  calls: Object.values(returns).map(callOf),
  spawns: [],
  endedAt: "2026-12-10T11:00:00Z",
});

test("HTML report: pieces still unread after the retry are a check by hand", () => {
  const html = htmlOf(healedReturns([]));
  assert.match(html, /Check by hand: the code lens did not read [^<]*piece-04\.diff/);
});

test("HTML report: nothing to check by hand once the retry read every piece", () => {
  assert.doesNotMatch(htmlOf(healedReturns()), /did not read/);
});
