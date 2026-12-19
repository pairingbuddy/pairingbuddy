// Edge gaps the safety net finds on a later attempt reach the build too (live, build unit T8c, Task 121): the build had
// already been sent back once for edge-1..5, the safety net's second attempt filed edge-6..8, and pb stopped the task as
// tests-not-built without handing them over. Their second pass had written "edge tests" that only grep the source text,
// which a RED must refuse as cover for a gap. Pure functions on synthetic inputs.
import { test } from "node:test";
import assert from "node:assert/strict";

import { STAGE_TRIES, edgeSendBackMayGo } from "../../shared-node/auto-route.mjs";
import { edgeGapsStop, sourceTextOnly, testBodyOf } from "../../shared-node/edge-behaviour.mjs";

const toBuild = (n) => Array.from({ length: n }, () => ({ from: "code-safety-net", to: "code-tdd" }));

test("gaps no build was handed yet go to the build on a later send-back, until the build's attempts are spent", () => {
  assert.equal(edgeSendBackMayGo({ sentBack: toBuild(1), fresh: true }), true, "the safety net's second attempt found new gaps: the build gets them");
  assert.equal(edgeSendBackMayGo({ sentBack: toBuild(STAGE_TRIES - 1), fresh: true }), false, "every attempt of the build is spent");
  assert.equal(edgeSendBackMayGo({ sentBack: toBuild(STAGE_TRIES - 1), fresh: true, asks: 1 }), true, "the human answered the ask: one more build");
  assert.equal(edgeSendBackMayGo({ sentBack: toBuild(1), fresh: false }), false, "gaps already handed and still unbuilt keep the one send-back");
});

const fix = (attempt) => ({ stage: "code-safety-net", attempt, key: `code-safety-net.fix.g1.r2.a${attempt}`, step: "fix" });

test("once the build's attempts are spent, the stop names each gap and what was tried for it", () => {
  const handed = { id: "edge-1", text: "the re-plan merge", from: fix(1), handed: { stage: "code-tdd", attempt: 2, times: 1 } };
  const late = { id: "edge-6", text: "the plan text is captured", from: fix(2) };

  const stop = edgeGapsStop([handed, late], { sentBack: 2 });

  assert.match(stop.failing[0], /^edge-1: the re-plan merge \(.*handed to the build once, at its attempt 2, and no test written for it went RED, then GREEN, or passed at once and then failed with its code taken away\)$/);
  assert.match(stop.failing[1], /^edge-6: the plan text is captured \(.*safety-net review's fix at attempt 2; never handed to the build: it was found after the build's last attempt\)$/);
  assert.match(stop.tried, /sent back to the build 2 times/);
  assert.match(stop.tried, /1 of the 2 gaps was handed to it/);
  assert.match(stop.tried, /1 was found after its last attempt/);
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
