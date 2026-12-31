// Edge gaps the safety net finds on a later attempt reach the build too (live, build unit T8c, Task 121): the build had
// already been sent back once for edge-1..5, the safety net's second attempt filed edge-6..8, and pb stopped the task as
// tests-not-built without handing them over. Their second pass had written "edge tests" that only grep the source text,
// which a RED must refuse as cover for a gap. A gap is built while the build has a send-back left; past it, a doubt at publish.
// Pure functions on synthetic inputs.
import { test } from "node:test";
import assert from "node:assert/strict";

import { GAPS_SPENT, edgeGapStates, edgeGapsToHand, gapDoubtText, sourceTextOnly, testBodyOf, unbuiltEdgeGaps, withEdgeGaps, withGapsHanded, withGapsLeft } from "../../shared-node/edge-behaviour.mjs";
import { evidenceRefusals } from "../../shared-node/publish.mjs";
import { handoffProblem } from "../../shared-node/stage-run.mjs";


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

// A second bug in a file the build already touched is no rework of the first: file overlap is a guess at meaning, not a
// declared fact (live: a destructive push and a stale-snapshot overwrite, each in a file an earlier gap named, were left
// unbuilt and the task ended). A gap is built while the build has a send-back left; past it, the gap is a doubt at publish.
test("a later round's gap on code the build already wrote goes to the build, and past the send-backs is a doubt at publish", () => {
  const stage = { name: "code-tdd", attempt: 7 };
  let tests = withEdgeGaps({}, ["orders keep their line keys", "an ordinal fallback"], fix(23, REPLAN));
  tests = { ...withGapsHanded(tests, ["edge-1", "edge-2"], stage), perTest: { t1: closed, t2: closed } };
  const rows = [row("t1", "edge-1"), row("t2", "edge-2")];

  tests = withEdgeGaps(tests, ["a widget push never overwrites newer state"], fix(25, REPLAN));
  tests = withEdgeGaps(tests, ["a new export format"], fix(25, ["src/export.mjs"]));

  assert.deepEqual(tests.edgeGaps.map(({ doubt }) => doubt), [undefined, undefined, undefined, undefined], "no gap is left by the files it names");
  assert.deepEqual(unbuiltEdgeGaps({ tests, rows }).map(({ id }) => id), ["edge-3", "edge-4"], "both go to the build");
  assert.deepEqual(edgeGapsToHand({ tests, rows, stage: { name: "code-tdd", attempt: 8 } }).map(({ id }) => id), ["edge-3", "edge-4"]);

  // Past the build's send-backs, what is left is the human's: nothing holds the task's end.
  const left = withGapsLeft(tests, ["edge-3", "edge-4"], GAPS_SPENT);
  assert.match(gapDoubtText(left.edgeGaps[2]), /edge-3: a widget push[\s\S]*send-backs[\s\S]*Keep the work[\s\S]*new task/);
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
