// A cap pb keeps resets once an input changes. Live: after a tests-red stop with the build's mends of a red suite at their
// cap, every new build run (after pb stage fail, after new guidance, after a rework pb accepted from a human answer)
// stopped at once with the same reason and made no commit: the mends' series was never reset, so the rework the human
// authorised was never tried. The rule: the stop keeps the inputs it was raised on (so a rerun on the same inputs is
// futile), and a run started on changed inputs (an answer, guidance, the task, the base or HEAD) starts a fresh series.
// The real pb CLI over a build whose one test is done and passes, while a test outside the task fails the full suite.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { CLI, git, gitEnv, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { readStageInputs } from "../../shared-node/stage-inputs.mjs";
import { inputsChanged } from "../../shared-node/futile-rerun.mjs";

after(removeTempDirs);

const listKey = (attempt) => `code-tdd.create-test-placeholders.-.r1.a${attempt}`;
const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const OUTSIDE = "tests/b.mjs::batch_fills";
const DONE = { selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t0" }, red: { done: true, sha: "x" }, green: { done: true, sha: "y" } };

function pbCall(repo, ...args) {
  try {
    return { ok: true, out: JSON.parse(execFileSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] })) };
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

// The build at `attempt`, sent back for a red suite, its one test done, its stage started on the inputs as they stand now.
function buildAt(repo, attempt) {
  repo.artifact(listKey(attempt), { commit_subject: "", files_changed: [], tests: [row("t0")] });
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    stop: null,
    stage: { name: "code-tdd", status: "active", runId: `wf_${attempt}`, attempt, startedAt: null, inputs: readStageInputs(repo.dir, ledger.task) },
    checkpoints: [...(ledger.checkpoints ?? []), { stage: "code-tdd", attempt, step: "placeholders", key: listKey(attempt), committed: false, sha: null }],
  }));
}

// A build sent back for a red suite (mends: its tries so far), its test outside the task failing the full suite.
function sentBackBuild(mends) {
  const repo = makeRepo({ ids: ["t0"] });
  repo.write("tests/a.mjs", "real t0\n");
  repo.write("tests/b.mjs", 'test("batch_fills", () => {\n  real\n});\n');
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "the task's test and an older one");
  repo.outcomes({ "tests/a.mjs::t0": 0, [OUTSIDE]: 1 });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, sentBack: [{ from: "code-safety-net", to: "code-tdd", seq: 1 }], tests: { perTest: { t0: DONE }, ...(mends === undefined ? {} : { mends }) } }));
  buildAt(repo, 1);
  return repo;
}

// A build whose mends of the red suite have stalled once already: two tries that left one test failing.
const stalledBuild = () => sentBackBuild({ tries: [1, 1], role: "implement-code" });

// A red suite is a fact only for the inputs it ran under (auto-loop.mjs parkInputs). Live: a build stopped tests-red on a
// full suite run under an old config and pb build; once they changed, its mends worked from the same stored red, never
// ran the suite again, and stopped on it for ever. The red of this very tree, now passing, under `inputs`.
function redOfThisTree(inputs) {
  const repo = sentBackBuild();
  pbCall(repo, "test", "--full");
  repo.outcomes({ "tests/a.mjs::t0": 0, [OUTSIDE]: 0 });
  if (inputs !== undefined) updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tests: { ...ledger.tests, full: { ...ledger.tests.full, inputs } } }));
  return repo;
}

test("a build sent back on a red suite run under other inputs runs the suite again, and goes on once it passes", () => {
  const repo = redOfThisTree("an older pb build");

  const finish = pbCall(repo, "stage", "finish");

  assert.doesNotMatch(JSON.stringify(finish.out), /batch_fills/, "no mend of the stored red");
  assert.equal(repo.ledger().tests.full.passed, true, "the suite ran again");
});

test("a build sent back on a red suite of this tree under the inputs of now mends it, with no second run", () => {
  const repo = redOfThisTree(undefined);

  const finish = pbCall(repo, "stage", "finish");

  assert.match(JSON.stringify(finish.out.mend), /batch_fills/);
});

test("the rule: a change in any input part is a change; inputs not read are none", () => {
  const was = { task: "t", head: "h", tree: "x", env: "e", build: "b", config: "c", guidance: "g" };
  assert.equal(inputsChanged(was, { ...was }), false);
  assert.equal(inputsChanged(was, { ...was, guidance: "g2" }), true);
  assert.equal(inputsChanged(was, { ...was, head: "h2" }), true);
  assert.equal(inputsChanged(undefined, was), false);
  assert.equal(inputsChanged(was, { ...was, head: null }), false);
});

test("mends that stall stop the run, and the stop keeps the inputs it was raised on", () => {
  const repo = stalledBuild();

  const stopped = pbCall(repo, "stage", "finish");

  assert.equal(stopped.ok, false);
  const { stop, tests } = repo.ledger();
  assert.equal(stop.code, "tests-red");
  assert.deepEqual(stop.inputs, readStageInputs(repo.dir, repo.ledger().task), "a rerun on the same inputs is futile");
  assert.deepEqual(tests.mends.stalledOn, stop.inputs);
});

test("a build run after new guidance starts a fresh series of mends instead of stopping at once", () => {
  const repo = stalledBuild();
  pbCall(repo, "stage", "finish");
  writeFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), JSON.stringify({ guidance: [{ text: "keep the queue order" }] }));
  buildAt(repo, 2);

  const finish = pbCall(repo, "stage", "finish");

  assert.equal(finish.ok, true, finish.out);
  assert.equal(finish.out.finished, false);
  assert.match(JSON.stringify(finish.out.mend), /batch_fills/, "the build mends the suite again");
  assert.equal(repo.ledger().stop, null);
  assert.deepEqual(repo.ledger().tests.mends.tries, [1], "a fresh series");
});

test("a build run on the same inputs as the stall stops again: nothing new to try", () => {
  const repo = stalledBuild();
  pbCall(repo, "stage", "finish");
  buildAt(repo, 2);

  const again = pbCall(repo, "stage", "finish");

  assert.equal(again.ok, false);
  assert.equal(repo.ledger().stop.code, "tests-red");
});

// The same family: a suite the build left red, its send-backs stalled, stops the run tests-red. A safety net run on new
// inputs (the human's answer, say) sends the run back to the build again instead of stopping at once.
const NET = "code-safety-net";
const redNet = (repo, attempt) => updateLedger(ledgerPathOf(repo), (ledger) => ({
  ...ledger,
  stop: null,
  stage: { name: NET, status: "active", runId: `wf_net_${attempt}`, attempt, startedAt: null, inputs: readStageInputs(repo.dir, ledger.task) },
  stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }],
  tests: { full: { stage: NET, attempt, passed: false, runs: [{ runner: "fake", argv: ["node", "fake.mjs"], exitCode: 1, timedOut: false, failures: [OUTSIDE], excerpt: OUTSIDE }] } },
}));

function stalledSendBacks() {
  const repo = makeRepo({ ids: [], taskType: "new_feature" });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, sentBack: [{ from: NET, to: "code-tdd", seq: 1 }, { from: NET, to: "code-tdd", seq: 2 }] }));
  redNet(repo, 1);
  return repo;
}

test("send-backs that stall stop the run tests-red, and the stop keeps its inputs", () => {
  const repo = stalledSendBacks();

  const back = pbCall(repo, "stage", "back");

  assert.equal(back.ok, true, back.out);
  assert.equal(back.out.stop.code, "tests-red");
  assert.deepEqual(repo.ledger().stop.inputs, readStageInputs(repo.dir, repo.ledger().task));
});

test("a safety net run on new inputs after the send-backs stalled sends the run back to the build again", () => {
  const repo = stalledSendBacks();
  pbCall(repo, "stage", "back");
  writeFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), JSON.stringify({ guidance: [{ text: "keep the queue order" }] }));
  redNet(repo, 2);

  const back = pbCall(repo, "stage", "back");

  assert.equal(back.ok, true, back.out);
  assert.equal(back.out.stop, undefined, "no stop at once");
  assert.equal(back.out.to, "code-tdd");
});

test("a safety net run on the same inputs after the send-backs stalled stops again", () => {
  const repo = stalledSendBacks();
  pbCall(repo, "stage", "back");
  redNet(repo, 2);

  const back = pbCall(repo, "stage", "back");

  assert.equal(back.out.stop?.code, "tests-red");
});
