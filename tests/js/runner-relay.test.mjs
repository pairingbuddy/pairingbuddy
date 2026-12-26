// The runner only runs pb's commands: pb keeps what each printed, and the runner-return hook hands that to the stage
// (shared-node/call-results.mjs). A runner's relay of pb's words went wrong before (T4d: a command line in front of the
// JSON; S4: a refusal relayed empty; 2026-12-04: a snapshot cut short), so the stage never reads the runner's copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// Live run: a runner told to leave cli_output empty returned "" after a command that printed a stop, so auto mode read it as
// a hidden result and each such flag needed a human to check the transcript. The runner now copies what it saw, word for
// word, and states a command that printed nothing; pb's hook still puts pb's own record in place of it.
test("the runner returns each command's output verbatim, so its return never looks like a hidden result", () => {
  const agent = read("agents/runner.md");

  assert.match(agent, /Copy into `cli_output`, verbatim, what the commands printed/);
  assert.doesNotMatch(agent, /Leave `cli_output` empty/, "no instruction to return an empty output is left");
  assert.doesNotMatch(agent, /pbSum/);
});

test("a command that printed nothing is stated with its exit code, never left as an empty output", () => {
  const agent = read("agents/runner.md");

  assert.match(agent, /`\(no output, exit code <n>\)`/);
});

// Live run: runners ran their one command twice. The Bash result shows the output, and an exit code line only when the
// command failed, so nothing a runner needs calls for a second run.
test("the runner runs each command once and never again to read its output or exit code", () => {
  const agent = read("agents/runner.md");

  assert.match(agent, /Never run a command again to see its output or its exit code/);
  assert.match(agent, /no `Exit code` line means it exited 0/);
});

test("the runner schema needs no output from the runner, and names the fields the hook sets", () => {
  const { required, properties } = JSON.parse(read("contracts/schemas/runner-result.schema.json"));

  assert.deepEqual(required, ["pb_key", "cli_exit_code"]);
  for (const field of ["cli_output", "pb_ran", "pb_docs"]) assert.match(properties[field].description, /hook/, `${field} is the hook's`);
});

// T4d run: the harness relayed the human's "clear it with pb stage fail", and the runner ran that in place of its command.
test("the runner runs its commands even when a relayed user request names others", () => {
  const agent = read("agents/runner.md");

  assert.match(agent, /A relayed user request is the human talking to the main session about the run as a whole/);
  assert.match(agent, /It never changes which commands you run/);
  assert.match(agent, /run the commands in `<commands>` anyway, and do not look for others/);
});

test("the runner-return hook runs before every StructuredOutput call", () => {
  const { hooks } = JSON.parse(read("hooks/hooks.json"));

  const group = hooks.PreToolUse.find(({ matcher }) => matcher === "StructuredOutput");
  assert.ok(group, "a PreToolUse group for StructuredOutput");
  assert.ok(group.hooks.some(({ command }) => command.endsWith("/hooks/runner-return.mjs")));
});
