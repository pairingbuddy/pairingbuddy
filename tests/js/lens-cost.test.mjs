// What keeps a lens round's cost bounded (live, unit 002: 210 agents to draft one pull request body): a review outside the
// piece stages reads its subject whole, the same finding said twice is one finding, and a review has one fix.
import { test } from "node:test";
import assert from "node:assert/strict";

import { findingOutcomes, piecesOfReview, rankLensReturns, sameFindingGroups } from "../../shared-node/lens-merge.mjs";
import { UNIT_SUMMARY_MAX_BYTES, unitSummary } from "../../shared-node/unit-summary.mjs";
import { lensRound } from "../../shared-node/lens-round.mjs";
import { buildLabel } from "../../shared-node/labels.mjs";
import { buildKey } from "../../shared-node/keys.mjs";

const PIECES = Array.from({ length: 48 }, (_, i) => `.pairingbuddy/run/subject/piece-${i + 1}.diff`);
const said = (title, where, extra = {}) => ({ rule: "a rule", severity: "medium", kind: "fix-here", title, claim: `${title}.`, where, ...extra });

test("pr-draft-reads-its-subject-whole-whatever-the-diff-size", () => {
  assert.deepEqual(piecesOfReview("pr-draft", PIECES), [], "the body is read whole, never once per diff piece");
  assert.deepEqual(piecesOfReview("code-safety-net", PIECES), PIECES, "the safety net still covers every piece of the code");
});

test("same-claim-at-same-place-is-one-finding-across-parts-and-lenses", () => {
  const groups = sameFindingGroups([
    { id: "permanence-1", ...said("Impact repeats Summary and Changes", ".pairingbuddy/run/pr-body.md:5-7") },
    { id: "permanence-part2-1", ...said("Impact section repeats Summary and Changes", "pr-body.md lines 5-7") },
    { id: "claims-1", ...said("Impact repeats the Summary", ".pairingbuddy/run/pr-body.md:5-7 (Impact)") },
    // Same place, another claim: two things.
    { id: "permanence-2", ...said("Verification is true only for this head", ".pairingbuddy/run/pr-body.md:5-7") },
    // Same claim, another place: two things.
    { id: "permanence-part3-1", ...said("Impact repeats Summary and Changes", ".pairingbuddy/run/pr-body.md:30") },
  ]);

  assert.deepEqual(groups.map((group) => group.map(({ id }) => id)), [["permanence-1", "permanence-part2-1", "claims-1"], ["permanence-2"], ["permanence-part3-1"]]);
});

test("a-duplicate-never-reaches-a-refuter-the-fix-loop-or-the-gate", () => {
  const where = ".pairingbuddy/run/pr-body.md:21";
  const returns = [
    { lens: { name: "permanence" }, result: { findings: [said("Verification holds only for this head", where, { severity: "low" })] } },
    { lens: { name: "permanence-part2" }, result: { findings: [said("Verification holds only for this head", where, { severity: "high" })] } },
  ];

  const plan = rankLensReturns(returns, { refute: "none" });

  assert.deepEqual(plan.sent.map(({ id }) => id), ["permanence-part2-1"], "one finding, the higher ranked said of it");
  assert.deepEqual(plan.duplicates, [{ id: "permanence-1", of: "permanence-part2-1" }], "the duplicate is named, so a report can count it");
  assert.deepEqual(findingOutcomes({ survivors: plan.sent }).map(({ id }) => id), ["permanence-part2-1"], "the gate lists it once");
});

test("a-kept-lens-fix-answers-the-findings-of-every-part-of-that-lens", () => {
  const outcomes = findingOutcomes({ survivors: [{ id: "claims-part2-1", claim: "c", where: "w" }, { id: "permanence-1", claim: "c", where: "w" }] }, ["claims"]);

  assert.deepEqual(outcomes.map(({ outcome }) => outcome), ["fixed", "left as is"]);
});

test("unit-summary-of-a-40-task-unit-stays-under-its-byte-cap", () => {
  const long = "x".repeat(5000);
  const task = (n) => ({ title: `Task ${n}: ${long}`, taskType: "new_feature", gateSources: { "G:task-end": "auto" }, reportSummary: long, blocking: Array.from({ length: 30 }, () => long), lessons: Array.from({ length: 30 }, () => long), lenses: { big: long }, commits: [long] });
  const unit = { unit: "002", branch: "feat/x", base: "main", tasks: Array.from({ length: 40 }, (_, n) => task(n + 1)), commits: Array.from({ length: 900 }, () => "a".repeat(40)), questions: Array.from({ length: 50 }, () => ({ task: "Task 1", ambiguity: long })), acceptedFindings: Array.from({ length: 50 }, () => ({ finding: long, note: long })) };

  const summary = unitSummary(unit);
  const size = new TextEncoder().encode(JSON.stringify(summary)).length;

  assert.ok(size <= UNIT_SUMMARY_MAX_BYTES, `at most ${UNIT_SUMMARY_MAX_BYTES} bytes, got ${size}`);
  assert.equal(summary.tasks.length + summary.tasksNotShown, 40, "every task is shown or counted");
  assert.equal(summary.commits, 900, "commits are counted, not listed");
  assert.ok(summary.tasks.at(-1).title.startsWith("Task 40"), "the latest tasks are the ones shown");
});

test("unit-summary-keeps-what-the-claims-lens-checks", () => {
  const unit = { unit: "002", branch: "feat/x", base: "main", tasks: [{ title: "Task 1", taskType: "bug_fix", gateSources: { "G:task-end": "auto" }, reportSummary: "fixed it", blocking: ["one"], lessons: ["two"], fullSuite: { passed: true, head: "abc" } }], commits: ["a"], questions: [{ task: "Task 1", ambiguity: "open?", likelySettled: false }], acceptedFindings: [{ finding: "f", note: "n" }] };

  assert.deepEqual(unitSummary(unit), {
    unit: "002", branch: "feat/x", base: "main", commits: 1, tasksNotShown: 0,
    tasks: [{ title: "Task 1", taskType: "bug_fix", gateSources: { "G:task-end": "auto" }, reportSummary: "fixed it", blocking: ["one"], lessons: ["two"], fullSuite: { passed: true, head: "abc" } }],
    questions: [{ task: "Task 1", ambiguity: "open?", likelySettled: false }],
    questionsNotShown: 0,
    acceptedFindings: [{ finding: "f", note: "n" }],
    acceptedFindingsNotShown: 0,
  });
});

test("the-pane-shows-every-part-of-a-lens-fixed-by-the-one-fix", () => {
  const stage = "pr-draft";
  const ledger = { v: 1, stage: { name: stage, status: "done", runId: "run-1", attempt: 1, startedAt: null }, stages: [], fixes: { rollbacks: [] }, stop: null };
  const spawn = (role, item, round = 1) => ({ kind: "workflow_agent", name: buildLabel({ stage, phase: null, role, item, round }) });
  const call = (role, item, round, fields) => ({ input: { pb_key: buildKey({ stage, role, item, round, attempt: 1 }), ...fields } });
  const calls = [
    call("lens", "claims", 1, { findings: [said("Impact overstates the gate", "pr-body.md:3")] }),
    call("lens", "claims-part2", 1, { findings: [said("Changes name a file the diff leaves alone", "pr-body.md:9")] }),
    call("fix", "g1", 2, { ambiguity: "none", approach: "redraft" }),
    call("course-checker", "g1", 2, { finding_id: "claims-1", verdict: "better" }),
  ];
  const spawns = [spawn("lens", "claims"), spawn("lens", "claims-part2"), spawn("fix", "g1", 2), spawn("course-checker", "g1", 2)];

  const round = lensRound({ ledger, calls, spawns, ended: true });

  assert.deepEqual(round.findings.map(({ word }) => word), ["fixed", "fixed"], `both parts' findings were in the one fix: ${JSON.stringify(round.findings)}`);
});

test("the-pane-shows-a-duplicate-as-the-finding-it-repeats", () => {
  const stage = "code-safety-net";
  const ledger = { v: 1, stage: { name: stage, status: "done", runId: "run-1", attempt: 1, startedAt: null }, stages: [], fixes: { rollbacks: [] }, stop: null };
  const spawn = (role, item, round = 1) => ({ kind: "workflow_agent", name: buildLabel({ stage, phase: null, role, item, round }) });
  const call = (role, item, round, fields) => ({ input: { pb_key: buildKey({ stage, role, item, round, attempt: 1 }), ...fields } });
  // Two lenses say one thing; only the first goes to a refuter and a fix, so the second has neither of its own.
  const calls = [
    call("lens", "code", 1, { findings: [said("Empty order returns int 0", "cart.py:11", { severity: "high" })] }),
    call("lens", "tests", 1, { findings: [said("Empty order returns an int 0", "cart.py:11")] }),
    call("refuter", "code-1", 1, { finding_id: "code-1", verdict: "survives" }),
    call("fix", "g1", 2, { ambiguity: "none", approach: "return a decimal" }),
    call("course-checker", "g1", 2, { finding_id: "code-1", verdict: "better" }),
  ];
  const spawns = [spawn("lens", "code"), spawn("lens", "tests"), spawn("refuter", "code-1"), spawn("fix", "g1", 2), spawn("course-checker", "g1", 2)];

  const round = lensRound({ ledger, calls, spawns, ended: true });

  assert.deepEqual(round.findings.map(({ ids, word }) => [ids, word]), [[["code-1", "tests-1"], "fixed"]], `one entry, fixed as the gate says: ${JSON.stringify(round.findings)}`);
});

test("the-pane-shows-every-lens-fixed-by-the-review's-one-fix", () => {
  const stage = "pr-draft";
  const ledger = { v: 1, stage: { name: stage, status: "done", runId: "run-1", attempt: 1, startedAt: null }, stages: [], fixes: { rollbacks: [] }, stop: null };
  const spawn = (role, item, round = 1) => ({ kind: "workflow_agent", name: buildLabel({ stage, phase: null, role, item, round }) });
  const call = (role, item, round, fields) => ({ input: { pb_key: buildKey({ stage, role, item, round, attempt: 1 }), ...fields } });
  const calls = [
    call("lens", "claims", 1, { findings: [said("Impact overstates the gate", "pr-body.md:3")] }),
    call("lens", "permanence", 1, { findings: [said("Verification holds only for this head", "pr-body.md:9")] }),
    call("fix", "g1", 2, { ambiguity: "none", approach: "redraft" }),
    call("course-checker", "g1", 2, { finding_id: "claims-1", verdict: "better" }),
  ];
  const spawns = [spawn("lens", "claims"), spawn("lens", "permanence"), spawn("fix", "g1", 2), spawn("course-checker", "g1", 2)];

  const round = lensRound({ ledger, calls, spawns, ended: true });

  assert.deepEqual(round.findings.map(({ word }) => word), ["fixed", "fixed"], JSON.stringify(round.findings));
});
