// An edge gap (shared-node/edge-behaviour.mjs) is behaviour pb handed back to the build because a step outside RED and
// GREEN would have written it with no failing test first. It is built when a test written for it went RED, then GREEN, or
// passed at once as a new test that runs the behaviour. Live gap (#232): the safety net's send-back was refused, the stage went on to docs and finish, and the handed-back
// behaviour stayed unwritten, shown only as findings left as is. An unbuilt gap now blocks at the task's end and at
// publish; the way on is the bounded send-back to the build, and once that is spent the unit is set aside with a question
// that carries the gap, where it came from and what was tried, never a skip.
import { test } from "node:test";
import assert from "node:assert/strict";

import { DOCS_BY, EDGE_GAPS_STOP_CODE, edgeGapStates, edgeGapsStop, edgeGapsToHand, gapsWithNoTestCase, noTestCaseText, pendingEdgeGaps, unbuiltEdgeGaps, withGapsHanded } from "../../shared-node/edge-behaviour.mjs";
import { handoffProblem } from "../../shared-node/stage-run.mjs";
import { evidenceRefusals } from "../../shared-node/publish.mjs";
import { askProblems } from "../../shared-node/ask-evidence.mjs";
import { STOP_ROUTES, PARK, edgeSendBackMayGo } from "../../shared-node/auto-route.mjs";

const fix = { stage: "code-safety-net", attempt: 1, key: "code-safety-net.fix.g1.r2.a1", step: "fix" };
const gap = (id, text, more = {}) => ({ id, text, from: fix, ...more });
const row = (id, caseId) => ({ test_id: id, test_case_id: caseId, scenario_id: caseId, runner_id: "node", test_file: "tests/a.test.mjs", test_function: id });
const closed = { red: { done: true }, green: { done: true } };
// What pb records when it took the code away and the test failed (shared-node/mutation-proof.mjs).
const PROOF = { files: ["src/a.mjs"], ref: "b".repeat(40), what: "before the task", mutation: "before", exitCode: 1, excerpt: "1 failed" };

test("an edge gap is built by a test written for it that the cycle closed: RED, then GREEN, or a pass at once", () => {
  const tests = {
    edgeGaps: [gap("edge-1", "the totals row"), gap("edge-2", "the signature block"), gap("edge-3", "the footer"), gap("acceptance-1", "the check fails")],
    perTest: { t1: closed, t2: { red: { done: true } }, t3: { covered: { done: true, proof: PROOF } }, t4: closed },
    cut: [{ id: "t4", reason: "the human cut it" }],
  };
  const rows = [row("t1", "edge-1"), row("t2", "edge-2"), row("t3", "edge-3"), row("t4", "acceptance-1")];

  assert.deepEqual(unbuiltEdgeGaps({ tests, rows }).map(({ id }) => id), ["edge-2", "acceptance-1"], "RED alone, or a cut test, builds nothing");
  assert.deepEqual(unbuiltEdgeGaps({ tests: { perTest: {} }, rows }), []);
  assert.deepEqual(unbuiltEdgeGaps({ tests: { edgeGaps: [gap("edge-1", "x")] } }).map(({ id }) => id), ["edge-1"], "with no test rows, nothing is built");
});

// Live, build unit T12d (Task 134): edge-2's new behaviour test passed at once (an earlier GREEN of the task had written the
// behaviour), pb status listed it as already passed, and pb task end refused the task as tests-not-built on edge-2.
// Live (2026-12-18): the gaps' behaviours already had tests in the repo. Any test pb proved fails without the branch's
// code builds a gap, new or existing; a grep of the source never does.
test("a gap is built by any test pb proved fails without the branch's code, a new one or existing ones; a grep of the source never", () => {
  const existing = (proofs) => ({ covered: { done: true, guard: "existing", existing: [{ test_file: "a", test_function: "b" }], proofs } });
  const tests = {
    edgeGaps: [gap("edge-1", "the scan flags a planted reference"), gap("edge-2", "the footer"), gap("edge-3", "the header"), gap("edge-4", "the title")],
    perTest: { t1: { covered: { done: true, after: { test_id: "t0" }, proof: PROOF } }, t2: existing([{ test_file: "a", test_function: "b", proof: PROOF }]), t3: closed, t4: existing(undefined) },
  };
  const rows = [row("t1", "edge-1"), row("t2", "edge-2"), row("t3", "edge-3"), row("t4", "edge-4")];
  const textOnly = (one) => (one.test_id === "t3" ? "reads a file's text and only matches words in it" : null);

  const states = edgeGapStates({ tests, rows, textOnly });

  assert.deepEqual(states.map(({ id, built }) => [id, built]), [["edge-1", true], ["edge-2", true], ["edge-3", false], ["edge-4", false]], "existing tests with no proof build nothing");
  assert.deepEqual(unbuiltEdgeGaps({ tests, rows, textOnly }).map(({ id }) => id), ["edge-3", "edge-4"], "task end reads the same rule");
  assert.deepEqual(edgeGapStates({ tests, rows }).map(({ built }) => built), [true, true, true, false], "with no source check, a closed test counts");
});

// Live (2026-12-18): a markdown doc updated to describe the new behaviour was filed as an edge gap, which no unit test can
// cover. Docs are not behaviour: the safety net's docs and claims checks review them.
test("a gap that names only docs files is closed as checked by review; one naming code stays a gap", () => {
  const tests = {
    edgeGaps: [
      gap("edge-1", "docs/guide.md describes the new flag"),
      gap("edge-2", "the new flag, as told in README.md", { from: { ...fix, files: ["src/flag.mjs"] } }),
      gap("edge-3", "the handbook describes the flag", { from: { ...fix, files: ["handbook/flags"] } }),
      gap("edge-4", "the footer, e.g. on page two"),
    ],
  };

  const states = edgeGapStates({ tests, docs: ["handbook/flags"] });

  assert.deepEqual(states.map(({ id, built, by }) => [id, built, by]), [["edge-1", true, DOCS_BY], ["edge-2", false, undefined], ["edge-3", true, DOCS_BY], ["edge-4", false, undefined]]);
});

// Live (2026-12-18): handed 9 gaps, the placeholders step decided each "is already tested" and wrote no test case, and the
// task looped back to the safety net until it stopped. Every gap handed at this attempt and not built needs a row, whose
// RED writes a test or names the existing ones.
test("the placeholders step must write a test case for every gap it was handed at this attempt", () => {
  const stage = { name: "code-tdd", attempt: 2 };
  const handed = (attempt) => ({ handed: { stage: "code-tdd", attempt, times: 1 } });
  const tests = {
    edgeGaps: [gap("edge-1", "the footer", handed(2)), gap("edge-2", "the header", handed(2)), gap("edge-3", "the index", handed(1)), gap("edge-4", "README.md describes the title", handed(2))],
  };

  const missing = gapsWithNoTestCase({ tests, rows: [row("t1", "edge-2")], stage });

  assert.deepEqual(missing.map(({ id }) => id), ["edge-1"], "edge-3 was handed at another attempt, edge-4 is docs");
  assert.match(noTestCaseText(missing), /edge-1 \(the footer\)[\s\S]*test_case_id[\s\S]*already_covered/);
});

// Live (#258): pb status showed edge-8 built ("docs: checked by review") while the tests-not-built stop listed it as never
// handed to the build. Every reader of edge gaps reads edgeGapStates, so none calls a gap open that another calls built.
test("every reader of edge gaps reads edgeGapStates: a gap it calls built is never pending, handed or stopped on", () => {
  const stage = { name: "code-tdd", attempt: 2 };
  const tests = {
    edgeGaps: [gap("edge-1", "the footer"), gap("edge-2", "the header"), gap("edge-8", "the handbook tells the flag", { from: { ...fix, files: ["handbook/flags"] } }), gap("edge-9", "the index", { handed: { stage: "code-tdd", attempt: 2, times: 1 } })],
    perTest: { t1: closed, t9: closed },
  };
  const facts = { tests, rows: [row("t1", "edge-1"), row("t9", "edge-9")], textOnly: (one) => (one.test_id === "t9" ? "greps" : null), docs: ["handbook/flags"] };
  const open = edgeGapStates(facts).filter(({ built }) => !built).map(({ id }) => id);

  assert.deepEqual(open, ["edge-2", "edge-9"]);
  assert.deepEqual(pendingEdgeGaps(facts).map(({ id }) => id), ["edge-2"], "the stop's never-handed list");
  assert.deepEqual(edgeGapsToHand({ ...facts, stage }).map(({ id }) => id), ["edge-2"], "the hand-off to the build");
  assert.deepEqual(gapsWithNoTestCase({ ...facts, stage }).map(({ id }) => id), [], "edge-9 has its row, edge-8 is docs");
  assert.doesNotMatch(handoffProblem("code-tdd", "/nowhere", { stage, tests }, facts), /handbook/);
});

// The live case (2026-12-18): a pass at once with no proof that the test can fail says nothing about the behaviour.
test("a gap's test that passed at once with no proof it can fail does not build it", () => {
  const tests = { edgeGaps: [gap("edge-1", "the footer")], perTest: { t1: { covered: { done: true, after: { test_id: "t0" } } } } };

  assert.deepEqual(unbuiltEdgeGaps({ tests, rows: [row("t1", "edge-1")] }).map(({ id }) => id), ["edge-1"]);
});

test("the build is handed each unbuilt gap once per attempt: one never handed, or one an earlier attempt left unbuilt", () => {
  const stage = { name: "code-tdd", attempt: 2 };
  const tests = {
    edgeGaps: [gap("edge-1", "a"), gap("edge-2", "b", { handed: { stage: "code-tdd", attempt: 1, times: 1 } }), gap("edge-3", "c", { handed: { stage: "code-tdd", attempt: 2, times: 2 } }), gap("edge-4", "d", { handed: { stage: "code-tdd", attempt: 1, times: 1 } })],
    perTest: { t4: closed },
  };

  const hand = edgeGapsToHand({ tests, rows: [row("t4", "edge-4")], stage });
  assert.deepEqual(hand.map(({ id }) => id), ["edge-1", "edge-2"]);
  const marked = withGapsHanded(tests, hand.map(({ id }) => id), stage);
  assert.deepEqual(marked.edgeGaps.map(({ id, handed }) => [id, handed?.attempt, handed?.times]), [["edge-1", 2, 1], ["edge-2", 2, 2], ["edge-3", 2, 2], ["edge-4", 1, 1]]);
});

test("the task's end sends the run back to the build for its unbuilt gaps within the send-back cap, and once more per answer of the human", () => {
  assert.equal(edgeSendBackMayGo({ sentBack: [], asks: 0 }), true);
  assert.equal(edgeSendBackMayGo({ sentBack: [{ from: "code-safety-net", to: "code-tdd" }], asks: 0 }), false, "the safety net's send-back spent the cap");
  assert.equal(edgeSendBackMayGo({ sentBack: [{ from: "code-safety-net", to: "code-scenarios" }], asks: 0 }), true, "a send-back elsewhere spends none of it");
  assert.equal(edgeSendBackMayGo({ sentBack: [{ to: "code-tdd" }], asks: 1 }), true, "the human answered the ask: one more build");
  assert.equal(edgeSendBackMayGo({ sentBack: [{ to: "code-tdd" }, { to: "code-tdd" }], asks: 1 }), false);
});

test("once the way on is spent, the stop sets the unit aside with the gap, where it came from and what was tried, and offers no skip", () => {
  const gaps = [gap("edge-1", "the totals row", { refused: true, handed: { stage: "code-tdd", attempt: 2, times: 2 } }), gap("acceptance-1", "the acceptance check `node accept.mjs` fails", { from: { stage: "code-tdd", attempt: 1, step: "acceptance" } })];

  const stop = edgeGapsStop(gaps, { sentBack: 1, hasBuild: true });

  assert.equal(stop.code, EDGE_GAPS_STOP_CODE);
  assert.equal(STOP_ROUTES[stop.code], PARK, "the unit is set aside, never retried as it is");
  assert.match(stop.failing[0], /edge-1: the totals row/);
  assert.match(stop.failing[0], /safety-net review's fix at attempt 1/);
  assert.match(stop.failing[1], /acceptance check/);
  assert.match(stop.failing[0], /handed to the build 2 times/);
  assert.match(stop.failing[1], /never handed to the build/);
  assert.match(stop.tried, /sent back to the build once/);
  assert.deepEqual(stop.items, ["the totals row", "the acceptance check `node accept.mjs` fails"], "what the pane's bounded summary counts and cuts");
  assert.equal(stop.noun, "behaviour");
  assert.ok(stop.options.some((option) => /already has a test/.test(option) && /already_covered/.test(option) && !/pb human/.test(option)), "a behaviour that already has a test is named by the build at RED, no human verb");
  for (const option of stop.options) assert.doesNotMatch(option, /\bskip|\bcut\b|left as is/i);
  assert.deepEqual(askProblems({ evidence: { failed: stop.failing, tried: stop.tried }, choices: stop.options.map((does) => ({ label: "Answer", does })), ask: stop.detail }), []);

  const noBuild = edgeGapsStop([gap("edge-1", "the totals row", { from: { stage: "code-refactor-apply", attempt: 1, step: "refactor-step" } })], { sentBack: 0, hasBuild: false });
  assert.match(noBuild.tried, /no build/);
  assert.match(noBuild.failing[0], /refactor/);
});

test("publish refuses a unit whose task record holds an unbuilt edge gap, and passes one whose gaps were built", () => {
  const HEAD = "a".repeat(40);
  const task = (edgeGaps) => ({ title: "Task A", stages: ["code-safety-net"], gateSources: {}, blocking: [], fullSuite: { passed: true, head: HEAD }, edgeGaps });
  const facts = (tasks) => ({
    unit: { unit: "u", branch: "feature", base: "main", baseSha: "b".repeat(40), tasks, commits: [] }, runStop: null, publishMode: "pr", coordination: null, commits: ["c".repeat(40)],
    changedConfigs: [], approval: "human", voidReason: null, lint: null, taskRunOpen: false, runSuite: null, safetyNets: ["code-safety-net"], planBoxes: null, planUnticked: null, planProblem: null, head: HEAD, dirty: [],
  });

  const refusals = evidenceRefusals(facts([task([{ id: "edge-1", text: "the totals row", built: false }, { id: "edge-2", text: "the footer", built: true }])]));
  assert.ok(refusals.some((reason) => /edge-1/.test(reason) && /the totals row/.test(reason) && !/edge-2/.test(reason)), refusals.join("\n"));
  assert.deepEqual(evidenceRefusals(facts([task([{ id: "edge-2", text: "the footer", built: true }])])).filter((reason) => /behaviour/.test(reason)), []);
  assert.deepEqual(evidenceRefusals(facts([task(undefined)])).filter((reason) => /behaviour/.test(reason)), [], "a task recorded before pb kept its gaps");
});
