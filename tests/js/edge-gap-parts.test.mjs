// A gap with several parts is several gaps. Live (twice on one unit): a safety-net fix refused as new behaviour was kept
// as one gap in its own words ("share the constants, type the handler, and derive the amounts"), the build wrote one test
// for one part, and the gap was marked built. The other parts dropped silently, and the next safety net had to find them
// again. Each part is now its own gap, so each needs a test of its own before it counts as built, and a part left over
// stays open for the task's end and the next look.
import { test } from "node:test";
import assert from "node:assert/strict";

import { behaviourParts, edgeGapStates, edgeGapsReport, unbuiltEdgeGaps, withEdgeGaps } from "../../shared-node/edge-behaviour.mjs";

const fix = { stage: "code-safety-net", attempt: 1, key: "code-safety-net.fix.g1.r2.a1", step: "fix", files: ["src/orders.mjs"] };
const row = (id, caseId) => ({ test_id: id, test_case_id: caseId, scenario_id: caseId, runner_id: "node", test_file: "tests/orders.test.mjs", test_function: id });
const closed = { red: { done: true }, green: { done: true } };

test("a list of actions splits into one part per action, its joining words dropped", () => {
  assert.deepEqual(behaviourParts("Share the widget constants and the setup helper, type the order handler, and derive each order's amounts from the fake's own state."), [
    "Share the widget constants and the setup helper",
    "type the order handler",
    "derive each order's amounts from the fake's own state",
  ]);
  assert.deepEqual(behaviourParts("Gate the health test on CI; inject the start function instead of mocking the module"), ["Gate the health test on CI", "inject the start function instead of mocking the module"]);
});

test("a list of things inside one action stays in that action", () => {
  assert.deepEqual(behaviourParts("Compared order rows without unit-less ones, extracted shared payment, not-found and lookup helpers, and added the unknown-order cancel check."), [
    "Compared order rows without unit-less ones",
    "extracted shared payment, not-found and lookup helpers",
    "added the unknown-order cancel check",
  ], "a past-tense list splits only where a past-tense word starts the next action");
  assert.deepEqual(behaviourParts("Make the base a required parameter on the order port, the widget store and the in-memory fake, and drop the fallback"), [
    "Make the base a required parameter on the order port, the widget store and the in-memory fake",
    "drop the fallback",
  ]);
  assert.deepEqual(behaviourParts("the order page shows the total, the tax and the due date"), ["the order page shows the total, the tax and the due date"], "one behaviour is one part");
  assert.deepEqual(behaviourParts("Call serveWidget(a, b) and `log(x, y)` once"), ["Call serveWidget(a, b) and `log(x, y)` once"], "commas inside brackets and code never split");
});

test("a refused fix's several parts are kept as one gap each, each knowing the whole it came from", () => {
  const whole = "Share the widget constants, type the order handler, and derive the amounts.";

  const { edgeGaps } = withEdgeGaps({}, [whole], fix);

  assert.deepEqual(edgeGaps.map(({ id, text }) => [id, text]), [["edge-1", "Share the widget constants"], ["edge-2", "type the order handler"], ["edge-3", "derive the amounts"]]);
  assert.deepEqual(edgeGaps.map(({ part }) => part), [1, 2, 3].map((n) => ({ n, of: 3, whole })));
  assert.deepEqual(edgeGaps.map(({ from }) => from), [fix, fix, fix], "each part keeps where it came from");
  const report = edgeGapsReport(edgeGaps);
  assert.match(report.gaps[1].description, /part 2 of 3 of "Share the widget constants, type the order handler, and derive the amounts\."/);
  assert.match(report.gaps[1].description, /each part is a gap of its own/);
});

test("the build's one test for one part builds that part alone, and the parts left over stay open", () => {
  const tests = { ...withEdgeGaps({}, ["Share the widget constants, type the order handler, and derive the amounts."], fix), perTest: { t1: closed } };
  const rows = [row("t1", "edge-3")];

  assert.deepEqual(edgeGapStates({ tests, rows }).map(({ id, built }) => [id, built]), [["edge-1", false], ["edge-2", false], ["edge-3", true]]);
  assert.deepEqual(unbuiltEdgeGaps({ tests, rows }).map(({ id }) => id), ["edge-1", "edge-2"]);
});

test("a later round's saying of the same parts repeats the earlier gaps, and one-part gaps and acceptance checks are kept whole", () => {
  let tests = withEdgeGaps({}, ["Share the widget constants, type the order handler"], fix);
  tests = withEdgeGaps(tests, ["Type the order handler, and share the widget constants"], { ...fix, attempt: 2 });
  tests = withEdgeGaps(tests, ["the totals row"], fix);
  tests = withEdgeGaps(tests, ["the acceptance check `node check.mjs, all` fails: a, b"], { step: "acceptance" }, "acceptance");

  const states = edgeGapStates({ tests, rows: [] });
  assert.deepEqual(states.map(({ id, duplicateOf }) => [id, duplicateOf ?? null]), [["edge-1", null], ["edge-2", null], ["edge-3", "edge-2"], ["edge-4", "edge-1"], ["edge-5", null], ["acceptance-1", null]]);
  assert.equal(tests.edgeGaps[4].part, undefined, "a one-part gap has no part");
  assert.equal(tests.edgeGaps[5].text, "the acceptance check `node check.mjs, all` fails: a, b");
});
