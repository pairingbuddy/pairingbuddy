// Every stage that snapshots reads pb's own record of its snapshot step (the runner-return hook puts it in the runner's
// return), so no slip of the runner's changes the corpus. A snapshot pb refused, or never answered after every rerun,
// stops the stage with a clear reason instead of a crash or a stage left active (live run, Task 115d2).
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";
import { CLI, agents, makeRepo, removeTempDirs } from "./real-cli-repo.mjs";

after(removeTempDirs);

const stagePath = (name) => fileURLToPath(new URL(`../../workflows/${name}.js`, import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "set x" } };
const commandsOf = (prompt) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(/^node \S+ /, ""));

const PATHS = ["CLAUDE.md"];
const SNAPSHOT = { ok: true, paths: PATHS, taskType: "new_feature", rolledBack: 0 };
const FULL_RED = { ok: true, key: "full", passed: false, runs: [{ runner: "fake", exitCode: 1, failures: [{ name: "t0", message: "AssertionError: {x} != {y}" }] }] };
const FULL_GREEN = { ok: true, key: "full", passed: true, runs: [{ runner: "fake", exitCode: 0 }] };

// Every stage that snapshots, with the commands of its snapshot step. The safety net runs its suite first, in the same call.
const SNAPSHOT_STAGES = [
  ["code-safety-net", ["test --full", "snapshot"]],
  ["code-scenarios", ["snapshot"]],
  ["intake", ["snapshot"]],
  ["pr-draft", ["snapshot"]],
  ["code-spike-document", ["snapshot"]],
];

// Answers every agent so the stage goes on; the snapshot step gets `snapshotRelay(commands, n)` for its n-th call.
function standIn(snapshotRelay, { back, suite } = {}) {
  let snapshots = 0;
  let suites = 0;
  return async (prompt, { agentType, schema }) => {
    const pb_key = schema?.properties?.pb_key?.enum?.[0];
    if (agentType === "pairingbuddy:runner") {
      const commands = commandsOf(prompt);
      if (suite && commands.length === 1 && commands[0] === "test --full") {
        suites += 1;
        return { pb_key, ...suite(suites) };
      }
      if (commands.at(-1) === "snapshot") {
        snapshots += 1;
        return { pb_key, ...snapshotRelay(commands, snapshots) };
      }
      if (commands[0] === "stage back" && back) return { pb_key, ...back };
      if (commands[0] === "pr lint") return { pb_key, cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, failures: [] }) };
      if (commands[0] === "spike state") return { pb_key, cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, spike: ".pairingbuddy/spike.json", findings: [] }) };
      return { pb_key, cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
    }
    if (agentType === "pairingbuddy:lens") return { pb_key, ambiguity: null, findings: [] };
    if (agentType === "pairingbuddy:enumerate-scenarios-and-test-cases") return { pb_key, ambiguity: "", scenarios: [{ scenario_id: "s1", description: "x", test_cases: [{ test_case_id: "t1", description: "x" }] }] };
    return { pb_key, ambiguity: "" };
  };
}

const runnerCommands = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => commandsOf(prompt));
const lensCorpora = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens").map(({ prompt }) => blockOf(prompt, "corpus").split("\n").map((line) => JSON.parse(line)));
const relayOf = (...docs) => ({ cli_exit_code: 0, cli_output: docs.map((doc) => (typeof doc === "string" ? doc : JSON.stringify(doc))).join("\n") });

for (const [name, commands] of SNAPSHOT_STAGES) {
  test(`${name}: the snapshot step runs its commands and its review gets the corpus pb printed`, async () => {
    const { calls, result } = await runScript(stagePath(name), { args: ARGS, agent: standIn(() => relayOf(FULL_GREEN, SNAPSHOT)) });

    assert.deepEqual(runnerCommands(calls).find((cmds) => cmds.at(-1) === "snapshot"), commands);
    assert.notEqual(result.stopReason, "step-failed", JSON.stringify(result));
    const corpora = lensCorpora(calls);
    assert.ok(corpora.length > 0, "the stage went on to its review");
    for (const corpus of corpora) assert.deepEqual(corpus, PATHS);
  });

  test(`${name}: a snapshot pb never answered runs again`, async () => {
    const relay = (_commands, n) => (n === 1 ? relayOf("the runner said something else") : relayOf(FULL_GREEN, SNAPSHOT));
    const { calls, result } = await runScript(stagePath(name), { args: ARGS, agent: standIn(relay) });

    assert.equal(runnerCommands(calls).filter((cmds) => cmds.at(-1) === "snapshot").length, 2, "the step runs again");
    assert.notEqual(result.stopReason, "step-failed");
    assert.ok(lensCorpora(calls).length > 0, "the stage went on to its review");
  });

  test(`${name}: a snapshot pb never answers stops the stage as relay-unread, never a crash`, async () => {
    const { calls, result } = await runScript(stagePath(name), { args: ARGS, agent: standIn(() => relayOf("{ not json")) });

    assert.equal(result.stopReason, "relay-unread");
    assert.deepEqual(runnerCommands(calls).at(-1), ["stage stop relay-unread"], "the stop is recorded, so the stage is not left active");
    assert.equal(lensCorpora(calls).length, 0, "no review runs on a corpus it never read");
  });

  test(`${name}: a snapshot pb refused stops the stage at once, with no second try`, async () => {
    const refused = { cli_exit_code: 1, cli_output: "pb: no open unit: run pb unit open first" };
    const { calls, result } = await runScript(stagePath(name), { args: ARGS, agent: standIn(() => refused) });

    assert.equal(runnerCommands(calls).filter((cmds) => cmds.at(-1) === "snapshot").length, 1);
    assert.equal(result.stopReason, "step-failed");
    assert.deepEqual(runnerCommands(calls).at(-1), ["stage stop step-failed"]);
  });
}

// The live case, and the path #131 meant: the suite is red before the first fix, so the run goes back to the build.
const SENT_BACK = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, from: "code-safety-net", to: "code-tdd", problem: "the full suite fails before the first fix", nextAttempt: 5 }) };

test("safety net: a red suite, then its snapshot, sends the run back to the build, spending no fix", async () => {
  const relay = () => relayOf(FULL_RED, { ...SNAPSHOT, paths: ["cli/pb.mjs"], suiteRun: true, suiteRed: true });
  const { calls, result } = await runScript(stagePath("code-safety-net"), { args: ARGS, agent: standIn(relay, { back: SENT_BACK }) });

  assert.equal(result.sentBack, "code-tdd", JSON.stringify(result));
  assert.deepEqual(calls.map(({ opts }) => opts.agentType), ["pairingbuddy:runner", "pairingbuddy:runner"], "the suite and snapshot, then the send-back: no lens, fix or docs agent");
});

test("safety net: a suite cut off as a job, then run again, still sends a red run back", async () => {
  const stillRunning = { cli_exit_code: 75, cli_output: "pb: still running: pb test --full (job 0123456789abcdef, started 2026-12-03T08:07:36.950Z). Nothing was lost: run the same command again to wait for it." };
  const relay = (_commands, n) => (n === 1 ? stillRunning : relayOf(FULL_RED, { ...SNAPSHOT, suiteRun: true, suiteRed: true }));
  const { calls, result } = await runScript(stagePath("code-safety-net"), { args: ARGS, agent: standIn(relay, { back: SENT_BACK }) });

  assert.deepEqual(runnerCommands(calls).slice(0, 2), [["test --full", "snapshot"], ["test --full", "snapshot"]], "the cut-off suite runs again, with its snapshot");
  assert.equal(result.sentBack, "code-tdd", JSON.stringify(result));
});

// pb keeps every command of a call under the call's key, in order, and the hook hands the stage all of them.
test("real CLI: a call of two commands comes back as pb's two records, in order", async () => {
  const repo = makeRepo();
  const run = agents(repo, () => ({}));
  const prompt = ["Return pb_key exactly as: k", "<commands>", `node ${CLI} tdd state --call code-tdd.runner.-.r1.a1`, `node ${CLI} snapshot --call code-tdd.runner.-.r1.a1`, "</commands>"].join("\n");
  const relay = await run(prompt, { agentType: "pairingbuddy:runner", schema: { properties: { pb_key: { enum: ["code-tdd.runner.-.r1.a1"] } } } });

  assert.equal(relay.pb_ran, 2);
  assert.equal(relay.cli_exit_code, 0, relay.cli_output);
  assert.ok(Array.isArray(relay.pb_docs[0].red), "the first record is the state");
  assert.ok(Array.isArray(relay.pb_docs[1].paths), "the second is the snapshot");
});
