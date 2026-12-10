// The runner only runs pb's commands: pb keeps what each printed, and the runner-return hook hands that to the stage
// (shared-node/call-results.mjs). The runner relaying pb's words is what went wrong before (T4d: a command line in front
// of the JSON; S4: a refusal relayed empty; 2026-12-04: a snapshot cut short), so it no longer relays them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("the runner agent is told to leave cli_output empty, since pb hands each command's words to the stage", () => {
  const agent = read("agents/runner.md");

  assert.match(agent, /Leave `cli_output` empty: pb hands each command's words to the stage itself/);
  assert.doesNotMatch(agent, /relay it in `cli_output`|Copy each output whole|pbSum/, "no instruction to relay pb's words is left");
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
