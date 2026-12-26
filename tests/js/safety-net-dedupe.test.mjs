// Three gaps a real safety-net run showed (on a pb before the one stall rule): the status said "fixes: 4 tried" beside a
// limit of 3; a finding the code lens had fixed came back from the done-conditions lens, was left as is and became an edge
// gap, so the send-back rebuilt what was just fixed; and two edge gaps said one behaviour, so it would be built twice.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { STALL_AFTER } from "../../shared-node/limits.mjs";
import { fixesOf, rolledBackCount } from "../../shared-node/stage-run.mjs";
import { fixesLine } from "../../shared-node/plain-names.mjs";
import { lensMapProblems } from "../../shared-node/lenses-contract.mjs";
import { rankLensReturns, sameFindingGroups } from "../../shared-node/lens-merge.mjs";
import { edgeGapStates, edgeGapsToHand, unbuiltEdgeGaps } from "../../shared-node/edge-behaviour.mjs";

const NET = "code-safety-net";
const NO_ARTIFACTS = join(mkdtempSync(join(tmpdir(), "dedupe-")), "task", "artifacts");
const fix = (group, round, attempt) => `${NET}.fix.${group}.r${round}.a${attempt}`;
const checkpoint = (key, attempt) => ({ step: "fix", key, committed: true, sha: "a1", stage: NET, attempt });
const LENSES = JSON.parse(readFileSync(new URL("../../contracts/lenses.json", import.meta.url), "utf8"));

// ---------- gap 1: the fixes a status shows are the ones the one stall rule counts ----------

test("fixes counts only the standing run's fixes: an earlier run's fixes never push it past the limit", () => {
  const earlier = [fix("g1", 2, 1), fix("g2", 2, 1), fix("g3", 2, 1)].map((key) => checkpoint(key, 1));
  const ledger = { stage: { name: NET, status: "active", runId: "wf_2", attempt: 2, startedAt: null }, checkpoints: [...earlier, checkpoint(fix("g1", 2, 2), 2)], fixes: { rollbacks: [] } };

  const fixes = fixesOf(ledger, NO_ARTIFACTS);

  assert.equal(fixes.attempts, 1, "the run that stands tried one fix; the three of the run before it were put away with it");
});

test("the undone fixes a status shows are the ones pb rollback counts toward the stall: since the last kept fix", () => {
  const ledger = {
    stage: { name: NET, status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    checkpoints: [checkpoint(fix("g1", 2, 1), 1), checkpoint(fix("g1", 3, 1), 1)],
    fixes: { rollbacks: [{ key: fix("g1", 2, 1), kind: "red" }] },
  };

  const fixes = fixesOf(ledger, NO_ARTIFACTS);

  assert.equal(fixes.rolledBack, rolledBackCount(ledger, NET, { sinceKept: true, artifactsDir: NO_ARTIFACTS }), "status and the loop count the same undos");
  assert.equal(fixes.rolledBack, 0, "a kept fix after the undo was progress, so no undo counts toward the stall");
});

test("the fixes' limit is the one stall rule, never a separate maxAttempts", () => {
  const fixes = fixesOf({ stage: { name: NET, status: "active", runId: "wf_1", attempt: 1, startedAt: null }, checkpoints: [], fixes: { rollbacks: [] } }, NO_ARTIFACTS);

  assert.equal(fixes.stallAfter, STALL_AFTER);
  assert.equal("maxAttempts" in fixes, false, "no second name for the limit");
  assert.equal("maxAttempts" in LENSES, false, "contracts/lenses.json holds no cap of its own");
  assert.match(lensMapProblems({ ...LENSES, maxAttempts: 3 }).join("\n"), /maxAttempts/, "a cap put back in the lens map is refused");
});

test("the status line never sets the fixes tried against the limit: the limit counts undos in a row", () => {
  const line = fixesLine({ attempts: 4, rolledBack: 1, stallAfter: STALL_AFTER });

  assert.equal(line, `fixes: 4 tried, 1 undone in a row (pb stops fixing at ${STALL_AFTER})`);
  assert.doesNotMatch(line, /allowed/);
});

// ---------- gap 2: one claim from two lenses is one finding ----------

const said = (title, where, more = {}) => ({ rule: "the summary is right", severity: "high", kind: "fix-here", title, claim: `${title}.`, where, ...more });

test("a lens naming only the file and a lens naming its lines make one finding when they make the same claim", () => {
  const groups = sameFindingGroups([
    { id: "code-3", ...said("The summary flag prints Done: None for a task with no done date", "cli/summary.py:40") },
    { id: "done-conditions-1", ...said("Summary flag prints Done: None when a task has no done date", "cli/summary.py (the --summary flag)") },
  ]);

  assert.deepEqual(groups.map((group) => group.map(({ id }) => id)), [["code-3", "done-conditions-1"]]);
});

test("two lenses pointing at overlapping lines with one claim make one finding; lines next to each other stay two", () => {
  const groups = sameFindingGroups([
    { id: "code-3", ...said("The summary flag prints Done: None for a task with no done date", "cli/summary.py:40-42") },
    { id: "done-conditions-1", ...said("Summary flag prints Done: None when a task has no done date", "cli/summary.py:41-44") },
    { id: "code-4", ...said("Totals ignore quantity", "cart.py:1") },
    { id: "code-5", ...said("Totals ignore discounts", "cart.py:2") },
  ]);

  assert.deepEqual(groups.map((group) => group.map(({ id }) => id)), [["code-3", "done-conditions-1"], ["code-4"], ["code-5"]]);
});

test("the same claim in another file, or another claim in the same file, stays its own finding", () => {
  const groups = sameFindingGroups([
    { id: "code-3", ...said("The summary flag prints Done: None for a task with no done date", "cli/summary.py:40") },
    { id: "code-4", ...said("The summary flag prints Done: None for a task with no done date", "cli/report.py") },
    { id: "done-conditions-1", ...said("Exit code is zero when the plan file is missing", "cli/summary.py") },
    { id: "code-5", ...said("The summary flag prints Done: None for a task with no done date", "cli/summary.py:90") },
    // Both name the file alone: no place two findings share.
    { id: "tests-1", ...said("Exit code is zero when the plan file is missing", "cli/summary.py") },
  ]);

  assert.deepEqual(groups.map((group) => group.map(({ id }) => id)), [["code-3"], ["code-4"], ["done-conditions-1"], ["code-5"], ["tests-1"]]);
});

test("the duplicate from the second lens never reaches the fix as a finding of its own", () => {
  const plan = rankLensReturns([
    { lens: { name: "code" }, result: { findings: [said("The summary flag prints Done: None for a task with no done date", "cli/summary.py:40")] } },
    { lens: { name: "done-conditions" }, result: { findings: [said("Summary flag prints Done: None when a task has no done date", "cli/summary.py")] } },
  ], { refute: "none" });

  assert.deepEqual([...plan.sent, ...plan.standing].map(({ id }) => id), ["code-1"]);
  assert.deepEqual(plan.duplicates, [{ id: "done-conditions-1", of: "code-1" }]);
});

test("an edge gap that makes the claim of a finding the review's fix answered is no work for the build", () => {
  const from = { stage: NET, attempt: 1, key: fix("g1", 2, 1), step: "fix", files: ["cli/summary.py"] };
  const tests = { edgeGaps: [{ id: "edge-1", text: "the summary flag prints Done: None when a task has no done date", from }] };
  const fixed = [{ id: "code-3", title: "Summary flag prints Done: None for a task with no done date", claim: "c", where: "cli/summary.py:40" }];

  const [gap] = edgeGapStates({ tests, fixed });

  assert.equal(gap.built, true, "the review's own fix answered it");
  assert.match(gap.by, /code-3/, "it says which finding's fix answered it");
  assert.deepEqual(unbuiltEdgeGaps({ tests, fixed }), [], "so no send-back builds it again");
});

test("an edge gap about something else, or in another file, still goes to the build", () => {
  const from = { stage: NET, attempt: 1, key: fix("g1", 2, 1), step: "fix", files: ["cli/report.py"] };
  const tests = { edgeGaps: [{ id: "edge-1", text: "the summary flag prints Done: None when a task has no done date", from }, { id: "edge-2", text: "a new --json flag prints the summary as JSON", from: { ...from, files: ["cli/summary.py"] } }] };
  const fixed = [{ id: "code-3", title: "Summary flag prints Done: None for a task with no done date", claim: "c", where: "cli/summary.py:40" }];

  assert.deepEqual(unbuiltEdgeGaps({ tests, fixed }).map(({ id }) => id), ["edge-1", "edge-2"]);
});

// ---------- gap 3: two edge gaps of one behaviour are one ----------

test("two edge gaps that say one behaviour are built once, the second noted as the first's", () => {
  const from = (key) => ({ stage: NET, attempt: 1, key, step: "fix", files: ["cli/summary.py"] });
  const tests = {
    edgeGaps: [
      { id: "edge-1", text: "a --json flag prints the summary as JSON", from: from(fix("g1", 2, 1)) },
      { id: "edge-2", text: "The summary flag prints \"Done: None.\" for a task with no done date", from: from(fix("g1", 2, 1)) },
      { id: "edge-3", text: "summary flag prints Done: None when the task has no done date", from: from(fix("g1", 3, 1)) },
    ],
  };

  const states = edgeGapStates({ tests });

  assert.equal(states[2].duplicateOf, "edge-2", "the later gap names the one it repeats");
  assert.equal(states[2].built, states[1].built, "a duplicate is built when the gap it repeats is");
  assert.deepEqual(unbuiltEdgeGaps({ tests }).map(({ id }) => id), ["edge-1", "edge-2"], "the build is sent each behaviour once");
  assert.deepEqual(edgeGapsToHand({ tests, stage: { name: "code-tdd", attempt: 2 } }).map(({ id }) => id), ["edge-1", "edge-2"], "and handed each once");
});

test("a later gap that repeats one already built is built too", () => {
  const from = { stage: NET, attempt: 1, step: "fix", files: ["cli/summary.py"] };
  const tests = {
    edgeGaps: [
      { id: "edge-2", text: "The summary flag prints Done: None for a task with no done date", from },
      { id: "edge-3", text: "summary flag prints Done: None when the task has no done date", from },
    ],
    perTest: { t1: { red: { done: true }, green: { done: true } } },
  };
  const rows = [{ test_id: "t1", test_case_id: "edge-2", scenario_id: "edge-2" }];

  const states = edgeGapStates({ tests, rows });

  assert.deepEqual(states.map(({ id, built }) => [id, built]), [["edge-2", true], ["edge-3", true]]);
});
