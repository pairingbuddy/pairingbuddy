// The runner is a model, and it can relay pb's JSON short or changed. Live safety net, 2026-12-04: the runner relayed
// `pb snapshot` without every field after its path list, suiteRed among them, so the stage read a red suite as green,
// reviewed, wrote docs, and pb refused the docs commit. pb prints a sum of each document first, and a stage acts only on
// documents whose sum matches: a changed one reads as unread, and the step runs again.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";
import { SUM_FIELD, relayIntact, relaySum, withRelaySum } from "../../shared-node/relay-sum.mjs";
import { CLI, gitEnv, makeRepo, removeTempDirs } from "./real-cli-repo.mjs";

after(removeTempDirs);

const SNAPSHOT_DOC = { ok: true, taskType: "bug_fix", rolledBack: 5, cutPresent: [], suiteRun: true, suiteRed: true, paths: ["CLAUDE.md", "cli/pb.mjs"] };

test("a document pb printed reads as intact, whatever whitespace or escaping the relay changed", () => {
  const doc = withRelaySum({ ok: true, note: "a <tag> & \"quotes\" é", n: 1.5, list: [1, { a: null }] });
  assert.equal(Object.keys(doc)[0], SUM_FIELD, "the sum comes first");
  assert.equal(relayIntact(doc), true);
  const pretty = JSON.stringify(doc, null, 2);
  const escaped = JSON.stringify(doc).replace(/</g, "\\u003c").replace(/é/g, "\\u00e9");
  for (const text of [pretty, escaped]) assert.equal(relayIntact(JSON.parse(text)), true, text);
});

test("a dropped, changed or added field breaks the sum", () => {
  const doc = withRelaySum(SNAPSHOT_DOC);
  const { suiteRed: _red, ...dropped } = doc;
  const tail = Object.fromEntries(Object.entries(doc).filter(([key]) => !["suiteRed", "suiteRun", "taskType"].includes(key)));
  for (const changed of [dropped, tail, { ...doc, suiteRed: false }, { ...doc, extra: 1 }, { ...doc, paths: ["CLAUDE.md"] }]) {
    assert.equal(relayIntact(changed), false, JSON.stringify(changed));
  }
});

test("a document with no sum is not pb's printing, and reads as it is", () => {
  assert.equal(relayIntact({ ok: true }), null);
  assert.equal(relayIntact(null), null);
  assert.equal(relayIntact([1]), null);
  assert.deepEqual(withRelaySum([1, 2]), [1, 2], "only an object takes a sum");
  assert.equal(relaySum({ a: 1 }), relaySum({ [SUM_FIELD]: "anything", a: 1 }), "the sum leaves its own field out");
});

test("real CLI: every JSON pb prints carries its sum first, and it matches", () => {
  const repo = makeRepo();
  for (const args of [["status"], ["tdd", "state"], ["snapshot"]]) {
    const out = execFileSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv() });
    const doc = JSON.parse(out);
    assert.equal(Object.keys(doc)[0], SUM_FIELD, `pb ${args.join(" ")} prints its sum first`);
    assert.equal(relayIntact(doc), true, `pb ${args.join(" ")}'s sum matches`);
  }
});

// The live relay, as the stage sees it: a snapshot the runner shortened is read as unread, so the snapshot runs again,
// and an intact one sends the red run back to the build. With no sum check the shortened one read as green.
const stagePath = fileURLToPath(new URL("../../workflows/code-safety-net.js", import.meta.url));
const ARGS = { attempt: 5, pluginRoot: "/plugins/pairingbuddy", task: { description: "set x" } };
const commandsOf = (prompt) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(/^node \S+ /, ""));
const stamped = (doc) => ({ cli_exit_code: 0, cli_output: JSON.stringify(withRelaySum(doc)) });
// What the live runner relayed: pb's document cut after its path list, closed off as if whole, sum and all.
const shortened = () => {
  const doc = withRelaySum(SNAPSHOT_DOC);
  return { cli_exit_code: 0, cli_output: JSON.stringify({ [SUM_FIELD]: doc[SUM_FIELD], ok: true, paths: doc.paths }) };
};
const SENT_BACK = stamped({ ok: true, from: "code-safety-net", to: "code-tdd", problem: "the full suite fails before the first fix (2 runs failed), so the build left a test failing", nextAttempt: 3 });

function safetyNet(snapshotRelay) {
  let snapshots = 0;
  const calls = [];
  const agent = async (prompt, { agentType, schema }) => {
    const pb_key = schema?.properties?.pb_key?.enum?.[0];
    calls.push(agentType === "pairingbuddy:runner" ? commandsOf(prompt).join(" && ") : agentType);
    if (agentType !== "pairingbuddy:runner") return { pb_key, ambiguity: "", commit_subject: "docs", files_changed: ["CHANGELOG.md"], findings: [] };
    const commands = commandsOf(prompt);
    if (commands.at(-1) === "snapshot") return { pb_key, ...snapshotRelay(++snapshots) };
    if (commands[0] === "test --full") return { pb_key, ...stamped({ ok: true, key: "full", passed: false, runs: [{ runner: "node", exitCode: 1 }] }) };
    if (commands[0] === "stage back") return { pb_key, ...SENT_BACK };
    return { pb_key, ...stamped({ ok: true, stop: { reason: commands[0] } }) };
  };
  return { agent, calls };
}

test("safety net: the live shortened snapshot is read as unread; the intact one sends the red run back, with no review or docs", async () => {
  const { agent, calls } = safetyNet((n) => (n === 1 ? shortened() : stamped(SNAPSHOT_DOC)));
  const { result } = await runScript(stagePath, { args: ARGS, agent });

  assert.equal(result.sentBack, "code-tdd", JSON.stringify(result));
  assert.deepEqual(calls, ["test --full", "snapshot", "snapshot", "stage back"], "the snapshot runs again; no lens, fix or docs agent");
});

test("safety net: a snapshot shortened every time stops the stage, and never reviews or writes docs on it", async () => {
  const { agent, calls } = safetyNet(() => shortened());
  const { result } = await runScript(stagePath, { args: ARGS, agent });

  assert.equal(result.stopReason, "relay-unread", "pb's own reply never came through whole, so the stop says so");
  assert.deepEqual(calls, ["test --full", "snapshot", "snapshot", "stage stop relay-unread"]);
});

test("safety net: a snapshot that finds no suite of this attempt runs the suite once more, then stops", async () => {
  const unrun = { ...SNAPSHOT_DOC, suiteRun: false, suiteRed: false };
  const { agent, calls } = safetyNet(() => stamped(unrun));
  const { result } = await runScript(stagePath, { args: ARGS, agent });

  assert.equal(result.stopReason, "step-failed");
  assert.deepEqual(calls, ["test --full", "snapshot", "test --full", "snapshot", "stage stop step-failed"], "a suite that never landed is never read as green");
});

test("safety net: a red start with every fix of the stage already used still goes back to the build", async () => {
  const { agent, calls } = safetyNet(() => stamped({ ...SNAPSHOT_DOC, rolledBack: 5 }));
  const { result } = await runScript(stagePath, { args: ARGS, agent });

  assert.equal(result.sentBack, "code-tdd", JSON.stringify(result));
  assert.deepEqual(calls, ["test --full", "snapshot", "stage back"]);
});
