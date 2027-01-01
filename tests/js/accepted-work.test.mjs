// An accepted answer is work, and work reaches a step that can do it. Live: the safety net stopped on a red type check
// in two test lines; the session named the one-line fix as a recommended rework, pb accepted it, cleared the stop and
// passed it on as text in the task. The stage ran the same check on the same HEAD and stopped the same way, again and
// again: its fixer was handed the check's error, never the answer. Now the answer is an item (a decision gap): the safety
// net hands it to its fixer first, whatever its own try counters say, and the item counts as done, handed on, or refused
// with a reason by what that fix did. Until then the stage neither finishes nor sends the run back.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { edgeGapStates, acceptedToHand } from "../../shared-node/edge-behaviour.mjs";
import { readStageInputs } from "../../shared-node/stage-inputs.mjs";
import { changesOf, workRoute } from "../../shared-node/auto-route.mjs";
import { stateFingerprint } from "../../shared-node/auto-loop.mjs";
import { blockOf, runScript } from "./harness.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const KEY = "code-safety-net.fix.g1.r2.a2";
const NET = { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 2, startedAt: null };
const ITEM = { id: "decision-1", text: "Give the two widget tests the widget type", from: { stage: "code-safety-net", attempt: 1, step: "decision", gate: "session" } };
const tried = { ...ITEM, tried: { stage: "code-safety-net", attempt: 2, key: KEY } };
const stateOf = (facts) => edgeGapStates({ rows: [], ...facts })[0];

test("an accepted item the fixer's commit took is done by that fix", () => {
  const state = stateOf({ tests: { edgeGaps: [tried] }, checkpoints: [{ step: "fix", key: KEY, committed: true, sha: "a".repeat(40) }] });

  assert.equal(state.built, true);
  assert.match(state.by, new RegExp(KEY));
});

// The fixer ran on it and changed nothing: it did all it can (Progress rule 4). A doubt pb keeps, with the fixer's own
// reason, never handed to the same step again.
test("an accepted item the fixer ran on and changed nothing is a doubt with its reason, never handed again", () => {
  const facts = { tests: { edgeGaps: [tried] }, rows: [], checkpoints: [{ step: "fix", key: KEY, committed: false, sha: null }], saidOf: (key) => (key === KEY ? { no_change_reason: "the widget tests already use the widget type" } : null) };

  const state = stateOf(facts);

  assert.equal(state.built, false);
  assert.match(state.doubt, /changed nothing: the widget tests already use the widget type/);
  assert.deepEqual(acceptedToHand({ ...facts, stage: { ...NET, attempt: 3 } }), []);
});

test("an accepted item whose fix pb set aside is refused, with the reason a doubt", () => {
  const state = stateOf({ tests: { edgeGaps: [tried] }, checkpoints: [{ step: "fix", key: KEY, committed: true }], rollbacks: [{ key: KEY, kind: "red" }] });

  assert.equal(state.built, false);
  assert.match(state.doubt, /set .*aside/);
  assert.match(state.doubt, /red/);
});

test("an accepted item the fixer named as behaviour is handed on to the build as the gaps it named", () => {
  const named = { id: "edge-1", text: "The widget keeps its colour", from: { stage: "code-safety-net", attempt: 2, step: "fix", key: KEY } };
  const [state] = edgeGapStates({ tests: { edgeGaps: [tried, named] }, rows: [], rollbacks: [{ key: KEY, kind: "unjudged" }] });

  assert.equal(state.built, true);
  assert.match(state.by, /edge-1/);
});

test("the safety net hands each open accepted item once per attempt, whatever was tried at an earlier one", () => {
  const facts = { tests: { edgeGaps: [ITEM, { ...ITEM, id: "decision-2", text: "Another answer", tried: { stage: "code-safety-net", attempt: 1, key: "code-safety-net.fix.g1.r2.a1" } }, { ...ITEM, id: "decision-3", text: "A third answer", tried: { stage: "code-safety-net", attempt: 2, key: KEY } }] }, rows: [] };

  assert.deepEqual(acceptedToHand({ ...facts, stage: NET }).map(({ id }) => id), ["decision-1", "decision-2"]);
});

test("a gap no answer made is no accepted item", () => {
  const facts = { tests: { edgeGaps: [{ ...ITEM, id: "edge-1", from: { stage: "code-safety-net", attempt: 1, step: "fix" } }] }, rows: [] };

  assert.deepEqual(acceptedToHand({ ...facts, stage: NET }), []);
});

// ---------- the real CLI ----------

const netRepo = (gaps) => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { taskType: "new_feature", stage: NET, stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }], tests: { edgeGaps: gaps } } });
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
  return repo;
};

test("pb snapshot at the safety net names the accepted items for its fixer, with the key that fix answers to, once per attempt", () => {
  const repo = netRepo([ITEM]);

  const first = pbJson(pb(repo, "snapshot").stdout);
  const again = pbJson(pb(repo, "snapshot").stdout);

  assert.equal(first.accepted.key, KEY);
  assert.deepEqual(first.accepted.findings.map(({ id }) => id), ["decision-1"]);
  assert.match(first.accepted.findings[0].claim, /Give the two widget tests the widget type/);
  assert.ok(Object.keys(first).indexOf("accepted") < Object.keys(first).indexOf("paths"), "it comes before the path list");
  assert.deepEqual(repo.ledger().tests.edgeGaps[0].tried, { stage: "code-safety-net", attempt: 2, key: KEY });
  assert.equal(again.accepted, undefined, "handed once at this attempt");
});

for (const verb of [["stage", "back"], ["stage", "finish"]]) {
  test(`pb ${verb.join(" ")} at the safety net refuses while an accepted item was not handed to its fixer`, () => {
    const repo = netRepo([ITEM]);

    const result = pb(repo, ...verb);

    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /decision-1/);
    assert.match(result.stderr, /fixer/);
  });
}

test("an answer added to the run changes what feeds the stage and the state pb fingerprints", () => {
  const repo = netRepo([]);
  const ledgerBefore = repo.ledger();
  const inputsBefore = readStageInputs(repo.dir, ledgerBefore.task);
  const printBefore = stateFingerprint(repo.dir);

  assert.equal(pb(repo, "question", "add", "--recommend", "give the widget test the widget type", "--text", "How", "does", "the", "check", "pass?").code, 0);

  assert.notEqual(readStageInputs(repo.dir, repo.ledger().task).task, inputsBefore.task, "the futile-rerun guard sees a changed task");
  assert.notEqual(stateFingerprint(repo.dir), printBefore, "the loop guard sees a changed state");
});

// A route with no test list (a refactoring) has no scenarios step to read the answer in the task: the item is made there
// too, so its safety net hands it on.
test("a recommended rework pb takes into a held refactoring run is an item for its safety net", () => {
  const held = { stage: NET, taskType: "refactoring", policy: { mode: "auto", source: "permission_mode" }, stages: [{ name: "code-refactor-scope", status: "done", attempt: 1 }, { name: "code-refactor-apply", status: "done", attempt: 1 }], stop: { code: "tests-red", reason: "tests-red: a check fails", seq: 7, why: "the same check still fails" }, stopsCleared: { "code-safety-net": 2 } };
  const repo = makeRepo({ ledger: held });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [] }));

  assert.equal(pb(repo, "question", "add", "--recommend", "give the two widget tests the widget type", "--text", "How", "does", "the", "check", "pass?").code, 0);

  assert.deepEqual((repo.ledger().tests.edgeGaps ?? []).map(({ id, text }) => [id, text]), [["decision-1", "give the two widget tests the widget type"]]);
});

// The route an accepted item takes is what it declares. Live: the safety net stopped red on a type check that needs a
// recorder the code does not have yet; its fixer was refused for writing new behaviour with no failing test; the session
// recommended building the recorder test first, and pb handed that to the same repair-only fixer, which was refused
// again, until the loop guard named only a park. A rework declared new behaviour (--new-behaviour) goes to the build.
const RECORDER = "Build the widget recorder test first, then the recorder the sender is given";
const REFUSED = { id: "edge-1", text: "A widget recorder the sender is given", from: { stage: "code-safety-net", attempt: 2, step: "fix", key: KEY, refused: true } };
function heldOnNewBehaviour() {
  const held = { stage: NET, taskType: "new_feature", policy: { mode: "auto", source: "permission_mode" }, stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }, NET], stop: { code: "tests-red", reason: "tests-red: the type check fails", seq: 7, why: "the widget sender needs a recorder" }, stopsCleared: { "code-safety-net": 2 }, gates: { "G:scenarios": { source: "auto" } }, tests: { edgeGaps: [REFUSED] } };
  const repo = makeRepo({ ledger: held });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [] }));
  return repo;
}
const actionOf = (repo) => pbJson(pb(repo, "status", "--action", "--json").stdout).action;

test("at a held safety net, pb's way out names the declaration that sends a rework writing new behaviour to the build", () => {
  assert.match(actionOf(heldOnNewBehaviour()), /question add --new-behaviour --recommend/);
});

test("a rework declared new behaviour, taken while the safety net is held red, goes to the build: status names the build, not the safety net or a park", () => {
  const repo = heldOnNewBehaviour();

  const added = pb(repo, "question", "add", "--new-behaviour", "--recommend", RECORDER, "--text", "The", "type", "check", "needs", "a", "recorder.");

  assert.equal(added.code, 0, added.stderr);
  const action = actionOf(repo);
  assert.match(action, /code-tdd/, action);
  assert.doesNotMatch(action, /code-safety-net|unit park/, action);
  const ledger = repo.ledger();
  const item = ledger.tests.edgeGaps.find(({ text }) => text === RECORDER);
  assert.equal(item.kind, "behaviour", "the item keeps what it declares");
  assert.deepEqual(acceptedToHand({ tests: ledger.tests, rows: [], stage: { ...NET, attempt: 3 } }), [], "never handed to the repair-only fixer");
});

// A defect the review found is a behaviour change: the same one declaration sends it to the build, with no recommendation.
test("a defect declared behaviour with no recommendation, taken while the safety net is held red, goes to the build too", () => {
  const repo = heldOnNewBehaviour();

  assert.equal(pb(repo, "question", "add", "--new-behaviour", "--text", "The", "widget", "retry", "skips", "step", "two").code, 0);

  assert.match(actionOf(repo), /code-tdd/);
  assert.equal(repo.ledger().tests.edgeGaps.at(-1).kind, "behaviour");
});

// One router decides who does a piece of work, from what it declares it changes.
test("what work declares it changes decides who does it; an older question's defect: true reads as behaviour", () => {
  const accepted = { from: { step: "decision" } };
  assert.equal(workRoute({ ...accepted, kind: "behaviour" }), "build");
  assert.equal(workRoute(accepted), "fixer", "an accepted repair declaring nothing is the fixer's");
  assert.equal(workRoute({ from: { step: "fix" } }), "build", "a step's new_behaviour item is behaviour");
  assert.equal(workRoute({ from: { step: "fix" }, kind: "structure" }), "refactor");
  assert.equal(workRoute({ changes: "structure", kind: "fix-here" }), "refactor", "a finding's changes");
  assert.equal(changesOf({ defect: true, kind: "question" }), "behaviour");
});

// ---------- the stage ----------

const STAGE = fileURLToPath(new URL("../../workflows/code-safety-net.js", import.meta.url));
const FINDING = { id: "decision-1", rule: "work pb accepted into this task is done", severity: "high", kind: "fix-here", title: ITEM.text, claim: ITEM.text, where: "" };
const keyOfPrompt = (prompt) => /Return pb_key exactly as: (\S+)/.exec(prompt)[1];

// A safety net whose suite is red at the start, with an accepted item to hand, and whose red stays red.
function redWithItem() {
  let snapshots = 0;
  return async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:refactor-code") return { pb_key: keyOfPrompt(prompt), ambiguity: "", commit_subject: "fix: widget type", files_changed: ["test/widget.test.ts"], approach: "do the answer" };
    if (agentType === "pairingbuddy:course-checker") return { pb_key: keyOfPrompt(prompt), finding_id: "decision-1", verdict: "better", mistake: "none", what_went_wrong: "" };
    if (agentType !== "pairingbuddy:runner") return {};
    const commands = blockOf(prompt, "commands");
    if (commands.includes("stage back")) return { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, from: "code-safety-net", stop: { code: "tests-red" } }) };
    if (commands.includes(" snapshot")) {
      snapshots += 1;
      return { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, taskType: "no_lenses", suiteRed: true, suiteRun: true, ...(snapshots === 1 ? { accepted: { key: KEY, findings: [FINDING] } } : {}), paths: [] }) };
    }
    return { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
  };
}

test("the safety net hands an accepted item to its fixer before its red route, and the suite runs again after it", async () => {
  const { calls } = await runScript(STAGE, { args: { attempt: 2, pluginRoot: "/plugins/pairingbuddy", task: { description: "set x" } }, agent: redWithItem() });

  const fixer = calls.findIndex(({ opts }) => opts.agentType === "pairingbuddy:refactor-code");
  const back = calls.findIndex(({ prompt, opts }) => opts.agentType === "pairingbuddy:runner" && blockOf(prompt, "commands").includes("stage back"));
  assert.ok(fixer > 0 && fixer < back, "the fixer comes before pb is asked where the red goes");
  assert.equal(keyOfPrompt(calls[fixer].prompt), KEY, "the fix answers to the key pb named");
  assert.deepEqual(JSON.parse(blockOf(calls[fixer].prompt, "findings")).map(({ id }) => id), ["decision-1"]);
  const snapshots = calls.filter(({ prompt, opts }) => opts.agentType === "pairingbuddy:runner" && blockOf(prompt, "commands").includes(" snapshot"));
  assert.equal(snapshots.length, 2, "the suite and snapshot run again on the fix");
  const checkpoint = calls.find(({ prompt, opts }) => opts.agentType === "pairingbuddy:runner" && blockOf(prompt, "commands").includes(`checkpoint --step fix --from ${KEY}`));
  assert.ok(checkpoint, "pb judges the fix under the key it named");
});
