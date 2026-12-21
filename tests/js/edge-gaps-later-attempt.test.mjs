// Edge gaps the safety net finds on a later attempt reach the build too (live, build unit T8c, Task 121): the build had
// already been sent back once for edge-1..5, the safety net's second attempt filed edge-6..8, and pb stopped the task as
// tests-not-built without handing them over. Their second pass had written "edge tests" that only grep the source text,
// which a RED must refuse as cover for a gap. A review converges: what the build cannot take is a doubt at publish.
// Pure functions on synthetic inputs.
import { test } from "node:test";
import assert from "node:assert/strict";

import { STAGE_TRIES, edgeSendBackMayGo } from "../../shared-node/auto-route.mjs";
import { GAPS_SPENT, edgeGapStates, edgeGapsToHand, gapDoubtText, sourceTextOnly, testBodyOf, unbuiltEdgeGaps, withEdgeGaps, withGapsHanded, withGapsLeft } from "../../shared-node/edge-behaviour.mjs";
import { evidenceRefusals } from "../../shared-node/publish.mjs";
import { handoffProblem } from "../../shared-node/stage-run.mjs";

const toBuild = (n) => Array.from({ length: n }, () => ({ from: "code-safety-net", to: "code-tdd" }));

test("gaps no build was handed yet go to the build on a later send-back, until the build's attempts are spent", () => {
  assert.equal(edgeSendBackMayGo({ sentBack: toBuild(1), fresh: true }), true, "the safety net's second attempt found new gaps: the build gets them");
  assert.equal(edgeSendBackMayGo({ sentBack: toBuild(STAGE_TRIES - 1), fresh: true }), false, "every attempt of the build is spent");
  assert.equal(edgeSendBackMayGo({ sentBack: toBuild(1), fresh: false }), false, "gaps already handed and still unbuilt keep the one send-back");
});

const fix = (attempt, files) => ({ stage: "code-safety-net", attempt, key: `code-safety-net.fix.g1.r2.a${attempt}`, step: "fix", files });
const REPLAN = ["shared-node/replan.mjs", "workflows/plan.js"];
const closed = { red: { done: true }, green: { done: true } };
const row = (id, caseId) => ({ test_id: id, test_case_id: caseId, scenario_id: caseId, runner_id: "node", test_file: "tests/a.test.mjs", test_function: id });
const HEAD = "a".repeat(40);
const publishFacts = (edgeGaps) => ({
  unit: { unit: "u", branch: "feature", base: "main", baseSha: "b".repeat(40), tasks: [{ title: "Task A", stages: ["code-safety-net"], gateSources: {}, blocking: [], fullSuite: { passed: true, head: HEAD }, edgeGaps }], commits: [] },
  runStop: null, publishMode: "pr", coordination: null, commits: ["c".repeat(40)], changedConfigs: [], approval: "human", voidReason: null, lint: null, taskRunOpen: false, runSuite: null,
  safetyNets: ["code-safety-net"], planBoxes: null, planUnticked: null, planProblem: null, head: HEAD, dirty: [],
});

// Live, build unit T8c (Task 121): the build wrote line-text keys (edge-17, edge-18), and the safety net's next round asked
// to undo them (edge-19), then for more on the same code (edge-20, edge-21). It never converged, and stopped at try 25.
test("a later round's finding on code the build already wrote for an earlier one is a doubt at publish, never a fix, and the task ends", () => {
  const stage = { name: "code-tdd", attempt: 7 };
  let tests = withEdgeGaps({}, ["line-text keys for unnumbered tasks", "an ordinal fallback"], fix(23, REPLAN));
  assert.deepEqual(tests.edgeGaps.map(({ doubt }) => doubt), [undefined, undefined], "a round's own gaps all go to the build");
  tests = { ...withGapsHanded(tests, ["edge-1", "edge-2"], stage), perTest: { t1: closed, t2: closed } };
  const rows = [row("t1", "edge-1"), row("t2", "edge-2")];

  tests = withEdgeGaps(tests, ["Undo the line-text matching and drop its tests"], fix(25, REPLAN));
  tests = withEdgeGaps(tests, ["a new export format"], fix(25, ["src/export.mjs"]));

  const undo = tests.edgeGaps.find(({ id }) => id === "edge-3");
  assert.match(undo.doubt, /already wrote/);
  assert.deepEqual(unbuiltEdgeGaps({ tests, rows }).map(({ id }) => id), ["edge-4"], "only the new subject goes to the build");
  assert.deepEqual(edgeGapsToHand({ tests, rows, stage: { name: "code-tdd", attempt: 8 } }).map(({ id }) => id), ["edge-4"]);
  assert.match(gapDoubtText(undo), /edge-3: Undo the line-text matching[\s\S]*Keep the work[\s\S]*new task/);

  // Past the build's send-backs, what is left is the human's too: nothing holds the task's end.
  const left = withGapsLeft(tests, ["edge-4"], GAPS_SPENT);
  assert.deepEqual(unbuiltEdgeGaps({ tests: left, rows }), []);
  assert.equal(handoffProblem("code-tdd", "/nowhere", { stage, tests: left }, { tests: left, rows }), null, "no send-back to the build");
  const record = edgeGapStates({ tests: left, rows }).map(({ id, text, built, doubt }) => ({ id, text, built, doubt }));
  assert.deepEqual(record.map(({ id, built }) => [id, built]), [["edge-1", true], ["edge-2", true], ["edge-3", false], ["edge-4", false]]);
  assert.deepEqual(evidenceRefusals(publishFacts(record)).filter((reason) => /behaviour/.test(reason)), [], "publish asks the human, it does not refuse");
});

const JS_GREP = `test("re-plan keeps checked tasks", () => {
  const skill = readFileSync(join(ROOT, "skills/planning/SKILL.md"), "utf8");
  assert.ok(skill.includes("mergeReplan"));
  assert.match(skill, /replanInput/);
});`;

const PY_GREP = `def test_plan_go_is_recorded():
    source = Path("cli/pb.mjs").read_text()
    assert "planGo" in source
    assert re.search(r"source:\\s*'human'", source)
`;

const PY_OPEN_GREP = `def test_skill_starts_the_plan_stage():
    with open("skills/planning/SKILL.md") as f:
        text = f.read()
    assert text.count("pb stage start") == 1
`;

const JS_CALL = `test("re-plan keeps checked tasks", () => {
  const plan = readFileSync(join(FIXTURES, "plan.md"), "utf8");
  const merged = mergeReplan(plan, "- [ ] new task");
  assert.ok(merged.includes("- [x] done task"));
});`;

const JS_CLI = `test("pb records planGo", () => {
  const out = spawnSync(process.execPath, [CLI, "gate", "answer"], { encoding: "utf8" });
  const ledger = readFileSync(join(dir, "ledger.json"), "utf8");
  assert.match(ledger, /planGo/);
  assert.equal(out.status, 0);
});`;

const PY_CALL = `def test_plan_go_is_recorded(tmp_path):
    text = (tmp_path / "ledger.json").read_text()
    record = answer_gate(text, "go plan and then execute")
    assert "planGo" in record
`;

const JS_NO_READ = `test("merge output", () => {
  const out = render();
  assert.match(out, /totals/);
});`;

test("a test that only reads source text and matches words in it is refused as cover, with what it does", () => {
  for (const body of [JS_GREP, PY_GREP, PY_OPEN_GREP]) {
    const why = sourceTextOnly(body);
    assert.notEqual(why, null, body);
    assert.match(why, /reads a file's text and only matches words in it/);
  }
});

test("a test that calls into the behaviour, or reads no file, is cover", () => {
  for (const body of [JS_CALL, JS_CLI, PY_CALL, JS_NO_READ]) assert.equal(sourceTextOnly(body), null, body);
});

test("a test's body is its own lines, up to the next test in the file", () => {
  const file = `import { test } from "node:test";\n\n${JS_GREP}\n\n${JS_CALL.replace("re-plan keeps checked tasks", "another")}\n`;

  assert.equal(testBodyOf(file, "re-plan keeps checked tasks"), JS_GREP);
  assert.match(testBodyOf(file, "another"), /mergeReplan\(plan/);
  assert.equal(testBodyOf(`${PY_GREP}\n${PY_CALL.replace("test_plan_go_is_recorded", "test_other")}`, "test_plan_go_is_recorded").trim(), PY_GREP.trim());
  assert.equal(testBodyOf(file, "not there"), null);
});
