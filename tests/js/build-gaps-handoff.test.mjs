// Which gaps the build owes has one answer (edge-behaviour.mjs buildGaps): the send-back that reruns the build, the hand-off
// to its placeholders step and the checkpoint that judges its test list all read it. Live (T14 Rework 10, 2027-01-01): the
// safety net sent edge-1 to edge-6 back to the build, but only the build's finish handed gaps to the placeholders step, so
// the step saw only the first scenarios (all covered), returned an empty list three times, and the stage stopped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const SCENARIOS = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";
const FIRST_LIST = "code-tdd.create-test-placeholders.-.r1.a1";
const FIX = { stage: "code-safety-net", attempt: 1, step: "fix" };
const BEHAVIOUR = { id: "edge-1", text: "an order with no lines totals zero", from: FIX };
const REPAIR = { id: "decision-1", text: "rename the orders log file", from: { stage: "code-tdd", attempt: 1, step: "decision" } };
const COVERED = { red: { done: true }, covered: { done: true }, selector: { test_case_id: "already-covered", scenario_id: "already-covered", runner_id: "fake", test_file: "tests/orders.mjs", test_function: "orders total their lines" } };

// A build on its second attempt, the safety net having sent it back, after a first pass whose list named only an existing test.
function sentBackBuild(edgeGaps, stage = { name: "code-tdd", attempt: 2 }) {
  const repo = makeRepo({
    ledger: {
      taskType: "new_feature",
      stage: { ...stage, status: "active", runId: "wf_2", startedAt: null },
      stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }, { name: "code-safety-net", status: "done", attempt: 1 }],
      sentBack: [{ from: "code-safety-net", to: "code-tdd", seq: 0, open: 1 }],
      checkpoints: [{ stage: "code-tdd", attempt: 1, step: "placeholders", key: FIRST_LIST }],
      tests: { perTest: { "covered-1": COVERED }, edgeGaps },
    },
  });
  const artifacts = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  writeFileSync(join(artifacts, `${SCENARIOS}.json`), JSON.stringify({ pb_key: SCENARIOS, ambiguity: "", scenarios: [] }));
  writeFileSync(join(artifacts, `${FIRST_LIST}.json`), JSON.stringify({ pb_key: FIRST_LIST, ambiguity: "", tests: [], already_covered: { existing_tests: [COVERED.selector], reason: "the orders test checks it" } }));
  return repo;
}

const state = (repo) => {
  const { code, stdout, stderr } = pb(repo, "tdd", "state");
  assert.equal(code, 0, stderr);
  return JSON.parse(stdout);
};

test("a build the safety net sent back hands its placeholders step the gaps it owes, and only those", () => {
  const repo = sentBackBuild([BEHAVIOUR, REPAIR]);

  const first = state(repo);

  const report = JSON.parse(readFileSync(join(repo.dir, first.coverageReport), "utf8"));
  assert.deepEqual(report.gaps.map(({ test_case_id: id }) => id), ["edge-1"], "the fixer's repair is no test case");
  assert.deepEqual(repo.ledger().tests.edgeGaps.map(({ id, handed }) => [id, handed?.attempt ?? null]), [["edge-1", 2], ["decision-1", null]]);
  assert.equal(state(repo).coverageReport, first.coverageReport, "every read of the attempt's state names the gaps it was handed");
});

test("a rerun whose earlier list named only existing tests shows the placeholders step that list", () => {
  const repo = sentBackBuild([BEHAVIOUR]);

  state(repo);

  const view = join(repo.dir, ".pairingbuddy", "run", "task", "tests-now.json");
  assert.ok(existsSync(view), "the tests path the step is given exists");
  assert.deepEqual(JSON.parse(readFileSync(view, "utf8")).tests.map(({ test_id: id }) => id), ["covered-1"]);
});

test("a repair routed to the fixer neither sends the run back to the build nor reaches its placeholders step", () => {
  const net = sentBackBuild([REPAIR], { name: "code-safety-net", attempt: 2 });
  const build = sentBackBuild([REPAIR]);

  const back = pb(net, "stage", "back");

  assert.notEqual(back.code, 0, back.stdout);
  assert.equal(net.ledger().sentBack.length, 1, "no send-back to the build");
  assert.equal(state(build).coverageReport, undefined);
  assert.equal(build.ledger().tests.edgeGaps[0].handed, undefined);
});
