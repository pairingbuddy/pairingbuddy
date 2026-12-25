// A stage reads what pb printed from pb's own record, never from the runner's copy of it. The runner is a model: it has
// relayed pb's JSON short (live safety net, 2026-12-04: a snapshot without suiteRed, read as a green suite), relayed it
// changed, wrapped it in its own words, or run nothing. pb keeps each `--call <key>` command's words and exit, and the
// runner-return hook puts them in place of the runner's return, so none of that reaches the stage.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { readCallResults } from "../../shared-node/call-results.mjs";
import { CLI, ROOT, STAGE_SCRIPT, agents, gitEnv, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

after(removeTempDirs);

const KEY = "code-tdd.runner.-.r1.a1";
const HOOK = join(ROOT, "hooks", "runner-return.mjs");

const pb = (repo, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv() });

// The hook as Claude Code runs it: the tool call on stdin, its answer on stdout.
function hook(repo, payload) {
  const out = execFileSync(process.execPath, [HOOK], { cwd: repo.dir, input: JSON.stringify({ hook_event_name: "PreToolUse", cwd: repo.dir, session_id: "s", ...payload }), encoding: "utf8", env: gitEnv() });
  return out.trim() === "" ? null : JSON.parse(out);
}

test("a command with --call keeps what it printed and how it exited, and runs as the same command without it", () => {
  const repo = makeRepo();
  const plain = pb(repo, "tdd", "state");
  const called = pb(repo, "tdd", "state", "--call", KEY);
  assert.equal(called.status, 0, called.stderr);
  assert.equal(called.stdout, plain.stdout, "the suffix changes nothing the verb does");
  const refused = pb(repo, "stage", "stop", "no-such-code", "--call", KEY);
  assert.notEqual(refused.status, 0);
  const kept = readCallResults(repo.dir, KEY);
  assert.deepEqual(kept.map((r) => [r.words.join(" "), r.exitCode]), [["tdd state", 0], ["stage stop no-such-code", refused.status]]);
  assert.deepEqual(kept[0].doc, JSON.parse(plain.stdout));
  assert.equal(kept[1].doc, null);
  assert.match(kept[1].output, /^pb: /m, "a refusal keeps pb's own words");
});

test("the hook puts pb's record in place of a runner's garbled return", () => {
  const repo = makeRepo();
  const real = pb(repo, "tdd", "state", "--call", KEY);
  const garbled = { pb_key: KEY, cli_exit_code: 0, cli_output: 'Here is the output: {"ok":true,"tests":[' };
  const answer = hook(repo, { tool_name: "StructuredOutput", agent_type: "pairingbuddy:runner", tool_input: garbled });
  const updated = answer.hookSpecificOutput.updatedInput;
  assert.equal(answer.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(updated.cli_output, real.stdout);
  assert.equal(updated.cli_exit_code, 0);
  assert.equal(updated.pb_ran, 1);
  assert.deepEqual(updated.pb_docs, [JSON.parse(real.stdout)]);
});

test("a runner that ran nothing returns that pb never answered, whatever it claims", () => {
  const repo = makeRepo();
  const claim = { pb_key: KEY, cli_exit_code: 0, cli_output: '{"ok":true,"finished":true,"stage":"code-tdd"}' };
  const updated = hook(repo, { tool_name: "StructuredOutput", agent_type: "pairingbuddy:runner", tool_input: claim }).hookSpecificOutput.updatedInput;
  assert.deepEqual({ code: updated.cli_exit_code, output: updated.cli_output, ran: updated.pb_ran }, { code: -1, output: "", ran: 0 });
});

// A stage's first call reads its args, and pb runs the stage's opening commands on it, so they spawn no runner of their own.
test("the hook answers a stage's first call with its args and runs its opening commands once", () => {
  const repo = makeRepo();
  const first = { pb_key: "code-tdd.runner.args.r1.a1", cli_exit_code: 0, cli_output: "" };
  const updated = hook(repo, { tool_name: "StructuredOutput", agent_type: "pairingbuddy:runner", tool_input: first }).hookSpecificOutput.updatedInput;
  assert.equal(updated.pb_ran, 2, "the args, then tdd state");
  assert.deepEqual(updated.pb_docs[0].opening, ["tdd state"]);
  assert.equal(updated.pb_docs[1].ok, true, "pb's own tdd state");
  hook(repo, { tool_name: "StructuredOutput", agent_type: "pairingbuddy:runner", tool_input: first });
  assert.equal(readCallResults(repo.dir, first.pb_key).length, 1, "a second StructuredOutput runs nothing again");
});

test("the hook leaves every other agent's return alone", () => {
  const repo = makeRepo();
  const lens = { pb_key: "code-tdd.lens.tests.r1.a1", findings: [] };
  assert.equal(hook(repo, { tool_name: "StructuredOutput", agent_type: "pairingbuddy:lens", tool_input: lens }), null);
  // A return filed under another role's key is not judged: only the agent the key names may have its step run.
  const forged = { pb_key: "code-tdd.implement-code.t0.r1.a1", commit_subject: "x", files_changed: [] };
  assert.equal(hook(repo, { tool_name: "StructuredOutput", agent_type: "pairingbuddy:lens", tool_input: forged }), null);
  assert.equal(hook(repo, { tool_name: "Bash", agent_type: "pairingbuddy:runner", tool_input: { command: "ls" } }), null);
});

// A build agent's return is judged as it lands: pb files it and runs its checkpoint, and the return carries pb's record.
// A second StructuredOutput under the same key runs nothing again.
test("the hook runs a build agent's checkpoint once, and its return carries pb's record of it", () => {
  const repo = makeRepo();
  repo.write("tests/a.mjs", "placeholder t0\n");
  const input = { pb_key: "code-tdd.create-test-placeholders.-.r1.a1", ambiguity: "", notes: "", commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0")], pb_call: { pb_ran: 1, pb_docs: [{ ok: true }] } };
  const payload = { tool_name: "StructuredOutput", agent_type: "pairingbuddy:create-test-placeholders", tool_input: input };

  const { pb_call: call, ...returned } = hook(repo, payload).hookSpecificOutput.updatedInput;

  const { pb_call: _claimed, ...own } = input;
  assert.deepEqual(returned, own, "the agent's own words pass as they were");
  assert.deepEqual(call.commands, ["checkpoint --step placeholders --from code-tdd.create-test-placeholders.-.r1.a1"]);
  assert.equal(call.cli_exit_code, 0, call.cli_output);
  assert.equal(call.pb_ran, 1);
  assert.equal(call.pb_docs[0].committed, true);
  assert.equal(hook(repo, payload).hookSpecificOutput.updatedInput.pb_call.pb_ran, 1, "pb's record of the one run");
  assert.equal(readCallResults(repo.dir, input.pb_key).length, 1);
});

// The whole build stage, with a runner that never relays pb's words faithfully: the stage finishes as it does with an
// honest one, since what it reads is pb's record.
const RUNNER_SLIPS = {
  "cuts every output short": (output) => output.slice(0, Math.floor(output.length / 2)),
  "wraps the output in its own words": (output) => `I ran the commands. ${output} All tests passed!`,
  "changes a field": (output) => output.replace(/"ok":true/g, '"ok":false'),
  "returns nothing": () => "",
};

for (const [slip, says] of Object.entries(RUNNER_SLIPS)) {
  test(`a runner that ${slip} changes nothing the build reads`, async () => {
    const repo = makeRepo({ ids: ["t0"] });
    const act = (role) => {
      if (role === "create-test-placeholders") {
        repo.write("tests/a.mjs", "placeholder t0\n");
        return { commit_subject: "add placeholder", files_changed: ["tests/a.mjs"], tests: [row("t0")] };
      }
      if (role === "implement-tests") {
        repo.write("tests/a.mjs", "real t0\n");
        return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
      }
      if (role === "implement-code") {
        repo.write("src.mjs", "the change\n");
        repo.outcomes({ "tests/a.mjs::t0": 0 });
        return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
      }
      if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 1, test_cases_total: 1, gaps: [] };
      if (role === "identify-test-issues" || role === "identify-code-issues") return { issues: [] };
      throw new Error(`unexpected agent ${role}`);
    };
    const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act, undefined, { runnerSays: says }), pbFinish: false });
    assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
    assert.equal(repo.ledger().stage.status, "done");
    assert.equal(repo.ledger().tests.perTest.t0.green?.done, true);
  });
}
