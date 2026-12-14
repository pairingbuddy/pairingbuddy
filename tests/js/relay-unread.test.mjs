// A reply from pb that the stage cannot read (the runner relayed something else, or nothing) is not a step that failed:
// pb was never heard. After its tries the stage stops as relay-unread, which says that and what to do, rather than the
// catch-all step-failed, whose "read the refusal" has no refusal to point at.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";
import { makeRepo, removeTempDirs, git } from "./real-cli-repo.mjs";
import { execFileSync } from "./pb-in-process.mjs";
import { join } from "node:path";
import { fileURLToPath as toPath } from "node:url";

after(removeTempDirs);

const stagePath = (name) => fileURLToPath(new URL(`../../workflows/${name}.js`, import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "set x" } };
const commandsOf = (prompt) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(/^node \S+ /, ""));
const runnerCommands = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => commandsOf(prompt));

const UNREAD = { cli_exit_code: 0, cli_output: "the runner said something else" };
const OK = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };

// Every runner call gets reply(commands); every other agent answers so the stage goes on.
function standIn(reply) {
  return async (prompt, { agentType, schema }) => {
    const pb_key = schema?.properties?.pb_key?.enum?.[0];
    if (agentType === "pairingbuddy:runner") {
      const commands = commandsOf(prompt);
      if (commands[0].startsWith("stage stop")) return { pb_key, ...OK };
      return { pb_key, ...reply(commands) };
    }
    if (agentType === "pairingbuddy:lens") return { pb_key, ambiguity: null, findings: [] };
    return { pb_key, ambiguity: "" };
  };
}

// Each stage's first read of pb's reply, never readable.
const STAGES = ["code-safety-net", "code-scenarios", "intake", "pr-draft", "code-spike-document", "code-refactor-scope", "code-refactor-apply", "code-spike-unit", "code-tdd"];

for (const name of STAGES) {
  test(`${name}: pb's reply it can never read stops the stage as relay-unread`, async () => {
    const { calls, result } = await runScript(stagePath(name), { args: ARGS, agent: standIn(() => UNREAD) });
    assert.equal(result.stopReason, "relay-unread", JSON.stringify(result).slice(0, 400));
    assert.deepEqual(runnerCommands(calls).at(-1), ["stage stop relay-unread"], "the stop is recorded, so the stage is not left active");
  });
}

test("code-tdd: a runner that comes back with nothing, every try, stops the stage as relay-unread", async () => {
  const { result } = await runScript(stagePath("code-tdd"), { args: ARGS, agent: standIn(() => ({})) });
  assert.equal(result.stopReason, "relay-unread");
});

const SNAPSHOT_RED = { ok: true, paths: ["CLAUDE.md"], taskType: "new_feature", rolledBack: 0, suiteRed: true };

test("safety net: a red suite whose send-back reply cannot be read stops as relay-unread, not tests-red", async () => {
  const reply = (commands) => (commands.at(-1) === "snapshot" ? { cli_exit_code: 0, cli_output: JSON.stringify(SNAPSHOT_RED) } : commands[0] === "stage back" ? UNREAD : OK);
  const { result } = await runScript(stagePath("code-safety-net"), { args: ARGS, agent: standIn(reply) });
  assert.equal(result.stopReason, "relay-unread");
});

test("safety net: a red suite whose send-back pb refuses still stops as tests-red", async () => {
  const reply = (commands) => (commands.at(-1) === "snapshot" ? { cli_exit_code: 0, cli_output: JSON.stringify(SNAPSHOT_RED) } : commands[0] === "stage back" ? { cli_exit_code: 1, cli_output: "pb: what code-safety-net was handed is usable" } : OK);
  const { result } = await runScript(stagePath("code-safety-net"), { args: ARGS, agent: standIn(reply) });
  assert.equal(result.stopReason, "tests-red");
});

const SNAPSHOT = { ok: true, paths: ["CLAUDE.md"], taskType: "new_feature", rolledBack: 0 };

test("pr-draft: a lint reply it cannot read stops as relay-unread", async () => {
  const reply = (commands) => (commands.at(-1) === "snapshot" ? { cli_exit_code: 0, cli_output: JSON.stringify(SNAPSHOT) } : commands[0] === "pr lint" ? UNREAD : OK);
  const { result } = await runScript(stagePath("pr-draft"), { args: ARGS, agent: standIn(reply) });
  assert.equal(result.stopReason, "relay-unread");
});

test("pr-draft: a lint pb refused stays step-failed: pb's own words say what went wrong", async () => {
  const reply = (commands) => (commands.at(-1) === "snapshot" ? { cli_exit_code: 0, cli_output: JSON.stringify(SNAPSHOT) } : commands[0] === "pr lint" ? { cli_exit_code: 1, cli_output: "pb: no draft to lint" } : OK);
  const { result } = await runScript(stagePath("pr-draft"), { args: ARGS, agent: standIn(reply) });
  assert.equal(result.stopReason, "step-failed");
});

test("real CLI: pb stage stop relay-unread says the reply could not be read and how to restart", () => {
  const repo = makeRepo();
  const cli = join(toPath(new URL("../..", import.meta.url)), "cli", "pb.mjs");
  const out = JSON.parse(execFileSync(process.execPath, [cli, "stage", "stop", "relay-unread"], { cwd: repo.dir, encoding: "utf8", env: { ...process.env, HOME: repo.dir } }));
  assert.equal(out.stop.code, "relay-unread");
  assert.match(out.stop.why, /could not be read/);
  assert.match(out.stop.detail, /no file changed|nothing was changed/i);
  assert.ok(out.stop.options.some((option) => /pb stage fail/.test(option) && /pb status --action/.test(option)), JSON.stringify(out.stop.options));
  assert.equal(repo.ledger().stop.code, "relay-unread");
  void git;
});
