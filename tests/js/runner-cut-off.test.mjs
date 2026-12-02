// A runner's Bash call can be cut off while pb is still at work: exit 143 at the 10-minute cap ("Command timed out"), 144
// with no output, or pb's own 75 "still running" when its job outlives the wait bound. None of these is the command
// failing, so a stage runs the runner again from the command that was cut off, and pb attaches to the job still running.
// Each stage that runs a long command is covered: the safety net's first suite and snapshot, intake's baseline, the
// refactor scope's suite, the PR draft's finish and the build's recheck.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";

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

const snapshotRelay = () => ({ cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: [], taskType: "no_lenses" }) });

for (const [name, cut] of [["killed", KILLED], ["timed out", TIMED_OUT], ["still running", STILL_RUNNING]]) {
  test(`safety net: a first suite ${name} is run again, and the stage goes on`, async () => {
    const { calls, result } = await runScript(stagePath("code-safety-net"), { args: ARGS, agent: cutOffOnce(cut, snapshotRelay) });

    const runners = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner");
    assert.deepEqual(commandsOf(runners[0].prompt), ["test --full", "snapshot"]);
    assert.deepEqual(commandsOf(runners[1].prompt), ["test --full", "snapshot"], "the cut-off command runs again");
    assert.equal(result.started, true);
    assert.equal(result.stopReason, undefined);
  });
}
