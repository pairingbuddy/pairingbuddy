// Each behaviour a step declares is a gap of its own. Live (twice on one unit): a safety-net fix refused as new behaviour
// was kept as one gap in its own words ("share the constants, type the handler, and derive the amounts"), the build wrote
// one test for one part, and the gap was marked built. The other parts dropped silently. A step now names one behaviour
// per new_behaviour item, and pb keeps each item whole as one gap: it never splits or sorts a text by its wording, so a
// list inside one behaviour stays one gap, and each declared behaviour needs a test of its own before it counts as built.
import { test } from "node:test";
import assert from "node:assert/strict";

import { edgeGapStates, edgeGapsReport, unbuiltEdgeGaps, withEdgeGaps } from "../../shared-node/edge-behaviour.mjs";

const fix = { stage: "code-safety-net", attempt: 1, key: "code-safety-net.fix.g1.r2.a1", step: "fix", files: ["src/orders.mjs"] };
const row = (id, caseId) => ({ test_id: id, test_case_id: caseId, scenario_id: caseId, runner_id: "node", test_file: "tests/orders.test.mjs", test_function: id });
const closed = { red: { done: true }, green: { done: true } };
const DECLARED = ["Share the widget constants", "type the order handler", "derive the amounts"];

test("each declared behaviour is kept whole as one gap, each knowing where it came from", () => {
  const { edgeGaps } = withEdgeGaps({}, DECLARED, fix);

  assert.deepEqual(edgeGaps.map(({ id, text }) => [id, text]), [["edge-1", DECLARED[0]], ["edge-2", DECLARED[1]], ["edge-3", DECLARED[2]]]);
  assert.deepEqual(edgeGaps.map(({ from }) => from), [fix, fix, fix]);
  assert.deepEqual(edgeGaps.map(({ part }) => part), [undefined, undefined, undefined]);
});

test("one item is one behaviour, whatever commas or lists its words hold: pb never splits it", () => {
  const { edgeGaps } = withEdgeGaps({}, ["the order page shows the total, the tax and the due date; and its footer"], fix);

  assert.deepEqual(edgeGaps.map(({ text }) => text), ["the order page shows the total, the tax and the due date; and its footer"]);
});

test("the build's one test for one behaviour builds that behaviour alone, and the ones left over stay open", () => {
  const tests = { ...withEdgeGaps({}, DECLARED, fix), perTest: { t1: closed } };
  const rows = [row("t1", "edge-3")];

  assert.deepEqual(edgeGapStates({ tests, rows }).map(({ id, built }) => [id, built]), [["edge-1", false], ["edge-2", false], ["edge-3", true]]);
  assert.deepEqual(unbuiltEdgeGaps({ tests, rows }).map(({ id }) => id), ["edge-1", "edge-2"]);
});

test("an older record's split gap still reads with the whole it came from", () => {
  const whole = "Share the widget constants, type the order handler, and derive the amounts.";
  const edgeGaps = DECLARED.map((text, i) => ({ id: `edge-${i + 1}`, text, from: fix, part: { n: i + 1, of: 3, whole } }));

  const report = edgeGapsReport(edgeGaps);

  assert.match(report.gaps[1].description, /part 2 of 3 of "Share the widget constants, type the order handler, and derive the amounts\."/);
});

test("a later round's saying of the same behaviours repeats the earlier gaps, and acceptance checks are kept whole", () => {
  let tests = withEdgeGaps({}, ["Share the widget constants", "type the order handler"], fix);
  tests = withEdgeGaps(tests, ["Type the order handler", "share the widget constants"], { ...fix, attempt: 2 });
  tests = withEdgeGaps(tests, ["the totals row"], fix);
  tests = withEdgeGaps(tests, ["the acceptance check `node check.mjs, all` fails: a, b"], { step: "acceptance" }, "acceptance");

  const states = edgeGapStates({ tests, rows: [] });
  assert.deepEqual(states.map(({ id, duplicateOf }) => [id, duplicateOf ?? null]), [["edge-1", null], ["edge-2", null], ["edge-3", "edge-2"], ["edge-4", "edge-1"], ["edge-5", null], ["acceptance-1", null]]);
  assert.equal(tests.edgeGaps[5].text, "the acceptance check `node check.mjs, all` fails: a, b");
});
