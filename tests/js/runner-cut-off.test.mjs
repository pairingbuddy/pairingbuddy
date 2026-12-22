// A runner's Bash call can be cut off while pb is still at work: exit 143 at the 10-minute cap ("Command timed out"), 144
// with no output, or pb's own 75 "still running" when its job outlives the wait bound. None of these is the command
// failing, so a stage runs the runner again from the command that was cut off, and pb attaches to the job still running.
// Each stage that runs a long command is covered: the safety net's first suite and snapshot, intake's baseline, the
// refactor scope's suite, the PR draft's finish and the build's recheck.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { blockOf, runScript, keyInPrompt } from "./harness.mjs";

const stagePath = (name) => fileURLToPath(new URL(`../../workflows/${name}.js`, import.meta.url));
const PLUGIN_ROOT = "/plugins/pairingbuddy";
const ARGS = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "set x" } };

const KILLED = { cli_exit_code: 144, cli_output: "Exit code 144" };
const TIMED_OUT = { cli_exit_code: 143, cli_output: "Exit code 143\nCommand timed out after 10m 0s" };
const STILL_RUNNING = { cli_exit_code: 75, cli_output: "pb: still running: pb test --full (job 0123456789abcdef, started 2026-12-02T20:42:10.000Z). Nothing was lost: run the same command again to wait for it." };

const commandsOf = (prompt) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(/^node \S+ /, ""));

// The runner is cut off on its first call, then relays what pb printed.
function cutOffOnce(cut, relay) {
  let cutOff = false;
  return async (prompt, { agentType }) => {
    if (agentType !== "pairingbuddy:runner") return {};
    if (!cutOff) {
      cutOff = true;
      return cut;
    }
    return relay(commandsOf(prompt));
  };
}

const snapshotRelay = (commands) => ({ cli_exit_code: 0, cli_output: [...(commands[0] === "test --full" ? [JSON.stringify({ ok: true, key: "full", passed: true, standing: "green" })] : []), JSON.stringify({ ok: true, paths: [], taskType: "no_lenses" })].join("\n") });

for (const [name, cut] of [["killed", KILLED], ["timed out", TIMED_OUT], ["still running", STILL_RUNNING]]) {
  test(`safety net: a first suite ${name} is run again, and the stage goes on`, async () => {
    const { calls, result } = await runScript(stagePath("code-safety-net"), { args: ARGS, agent: cutOffOnce(cut, snapshotRelay) });

    const runners = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner");
    assert.deepEqual(commandsOf(runners[0].prompt), ["test --full", "snapshot"]);
    assert.deepEqual(commandsOf(runners[1].prompt), ["test --full", "snapshot"], "the cut-off command runs again, then the snapshot");
    assert.equal(result.started, true);
    assert.equal(result.stopReason, undefined);
  });
}

// Answers every agent the way the stage needs to go on, and cuts the runner off the first time `cutAt` is its first command.
function standInCutOffAt(cutAt, cut, green) {
  let cutOff = false;
  return async (prompt, { agentType, schema }) => {
    const pb_key = keyInPrompt(prompt);
    if (agentType === "pairingbuddy:runner") {
      const commands = commandsOf(prompt);
      if (commands[0] === cutAt && !cutOff) {
        cutOff = true;
        return cut;
      }
      return { pb_key, ...green };
    }
    if (agentType === "pairingbuddy:lens") return { pb_key, ambiguity: null, findings: [] };
    if (agentType === "pairingbuddy:scope-refactoring") return { pb_key, ambiguity: "", code_issues: [], test_issues: [] };
    return { pb_key };
  };
}

const runnerCommands = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => commandsOf(prompt));

test("intake: a baseline cut off mid-run is run again from the baseline", async () => {
  const green = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: ["CLAUDE.md"] }) };
  const { calls, result } = await runScript(stagePath("intake"), { args: ARGS, agent: standInCutOffAt("test --baseline", KILLED, green) });

  const runs = runnerCommands(calls);
  assert.deepEqual(runs.slice(-2), [["test --baseline", "stage finish"], ["test --baseline", "stage finish"]]);
  assert.equal(result.started, true);
});

test("refactor scope: a first suite cut off mid-run is run again, not taken for a red suite", async () => {
  const green = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, key: "full", passed: true, standing: "green", runs: [{ exitCode: 0 }] }) };
  const { calls, result } = await runScript(stagePath("code-refactor-scope"), { args: ARGS, agent: standInCutOffAt("test --full", TIMED_OUT, green) });

  assert.deepEqual(runnerCommands(calls).slice(0, 2), [["test --full"], ["test --full"]]);
  assert.ok(calls.some(({ opts }) => opts.agentType === "pairingbuddy:scope-refactoring"), "the stage went on to scope the refactoring");
  assert.notEqual(result.stopReason, "step-failed");
});

test("a command that really failed is not run again: a pb refusal is relayed as it is", async () => {
  const refused = { cli_exit_code: 1, cli_output: "pb: the run has stopped: x" };
  let runs = 0;
  const agent = async (_prompt, { agentType }) => {
    if (agentType !== "pairingbuddy:runner") return {};
    runs += 1;
    return refused;
  };
  const { result } = await runScript(stagePath("code-safety-net"), { args: ARGS, agent });
  assert.equal(runs, 2, "the suite ran once, then the stop was recorded");
  assert.equal(result.stopReason, "step-failed");
});

// Live T8a safety net, 2026-12-12: an answer that counted more commands than the call held sent the runner an empty
// list, which ran nothing. A still-running call is run again from a command it holds, never from past its end.
test("a still-running call whose answer counts more commands than it held is run again from its last command, never empty", async () => {
  const commands = [];
  let first = true;
  const agent = async (prompt, { agentType }) => {
    if (agentType !== "pairingbuddy:runner") return {};
    commands.push(commandsOf(prompt));
    if (first) {
      first = false;
      return { ...STILL_RUNNING, pb_ran: 3, pb_docs: [null, null, null] };
    }
    return snapshotRelay(commandsOf(prompt));
  };
  await runScript(stagePath("code-safety-net"), { args: ARGS, agent });
  assert.deepEqual(commands[0], ["test --full", "snapshot"]);
  assert.ok(commands.every((cmds) => cmds.length > 0 && cmds[0] !== ""), `no runner call is empty: ${JSON.stringify(commands)}`);
  assert.deepEqual(commands[1], ["snapshot"], "the last command is run again");
});

test("a call cut off every time is run again until the reruns stall, then the stage stops as step-failed", async () => {
  const commands = [];
  const agent = async (prompt, { agentType }) => {
    if (agentType !== "pairingbuddy:runner") return {};
    commands.push(commandsOf(prompt));
    return commandsOf(prompt)[0].startsWith("stage stop") ? { cli_exit_code: 0, cli_output: "{}" } : KILLED;
  };
  const { result } = await runScript(stagePath("code-safety-net"), { args: ARGS, agent });
  assert.equal(commands.filter((cmds) => cmds[0] === "test --full").length, 4, "the call and its reruns until they stall");
  assert.deepEqual(commands.at(-1), ["stage stop step-failed"], "pb's reply never came through, so the stop says so");
  assert.equal(result.stopReason, "step-failed");
});

test("every built stage runs its runner through the one call that runs a cut-off call again", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const dir = fileURLToPath(new URL("../../workflows/", import.meta.url));
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".js"))) {
    // The start's call (pbStart) runs no command: the runner-return hook answers it whole, so there is nothing to cut off.
    const text = readFileSync(`${dir}${name}`, "utf8").replace(/\nasync function pbStart\(stage\) \{[\s\S]*?\n\}\n/, "\n");
    if (!text.includes("'pairingbuddy:runner'")) continue;
    assert.equal(text.match(/agentType: 'pairingbuddy:runner'/g)?.length, 1, `${name} spawns the runner in one place`);
    assert.ok(text.includes("resumeAt(run.result"), `${name} runs a cut-off call again`);
  }
});
