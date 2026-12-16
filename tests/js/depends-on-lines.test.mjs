// Scenario: depends-on-lines. decompose-tracer-bullets writes Depends on lines and a declared dependency reaches the returned output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-tracers.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };

const decomposerPrompt = readFileSync(new URL("../../agents/decompose-tracer-bullets.md", import.meta.url), "utf8");

test("decompose-tracer-bullets instructs a Depends on line for each tracer that needs another one's code and none for tracers that only follow in order", () => {
  const writeWhenNeedsCode = "Write a `Depends on:` line for each TB that needs another TB's code.";
  const omitWhenOnlyOrder = "Write no `Depends on:` line for a TB that only follows another in order.";

  assert.ok(
    decomposerPrompt.includes(writeWhenNeedsCode),
    `the prompt says a tracer gets a Depends on line when it needs another tracer's code: ${writeWhenNeedsCode}`,
  );
  assert.ok(
    decomposerPrompt.includes(omitWhenOnlyOrder),
    `the prompt says tracers that only follow in order get no Depends on line: ${omitWhenOnlyOrder}`,
  );
});

test("a dependency the decomposer declares for tracer TB-2 on TB-1 is carried in the plan-tracers returned output", async () => {
  const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)[1];
  const relayed = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: ["CLAUDE.md"] }) };
  const tracer = (id, dependsOn) => ({
    id,
    name: `tracer ${id}`,
    goal: `deliver ${id}`,
    verification: `${id} works end to end`,
    depends_on: dependsOn,
    tasks_summary: [`build ${id}`],
    includes_spike: false,
  });
  const declaring = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:decompose-tracer-bullets") {
      return { pb_key: keyOf(prompt), ambiguity: "", notes: "", tracer_bullets: [tracer("TB-1", []), tracer("TB-2", ["TB-1"])] };
    }
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    if (agentType === "pairingbuddy:runner") return relayed;
    return {};
  };

  const { result } = await runScript(STAGE, { args: ARGS, agent: declaring });

  const returned = result.result.tracer_bullets.find(({ id }) => id === "TB-2");
  assert.deepEqual(returned.depends_on, ["TB-1"], "TB-2 keeps its declared dependency on TB-1 in the returned output");
});

test("a tracer that declares no dependency has none in the plan-tracers returned output", async () => {
  const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)[1];
  const relayed = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: ["CLAUDE.md"] }) };
  const tracer = (id, dependsOn) => ({
    id,
    name: `tracer ${id}`,
    goal: `deliver ${id}`,
    verification: `${id} works end to end`,
    depends_on: dependsOn,
    tasks_summary: [`build ${id}`],
    includes_spike: false,
  });
  const declaring = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:decompose-tracer-bullets") {
      return { pb_key: keyOf(prompt), ambiguity: "", notes: "", tracer_bullets: [tracer("TB-1", []), tracer("TB-2", ["TB-1"])] };
    }
    if (agentType === "pairingbuddy:lens") return { findings: [] };
    if (agentType === "pairingbuddy:runner") return relayed;
    return {};
  };

  const { result } = await runScript(STAGE, { args: ARGS, agent: declaring });

  const returned = result.result.tracer_bullets.find(({ id }) => id === "TB-1");
  assert.deepEqual(returned.depends_on, [], "TB-1 declares no dependency and has none in the returned output");
});

test("the dependency-truth lens prompt is given the declared dependencies so it can test them against the real code", async () => {
  const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)[1];
  const relayed = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: ["CLAUDE.md"] }) };
  const tracer = (id, dependsOn) => ({
    id,
    name: `tracer ${id}`,
    goal: `deliver ${id}`,
    verification: `${id} works end to end`,
    depends_on: dependsOn,
    tasks_summary: [`build ${id}`],
    includes_spike: false,
  });
  const lensPrompts = [];
  const declaring = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:decompose-tracer-bullets") {
      return { pb_key: keyOf(prompt), ambiguity: "", notes: "", tracer_bullets: [tracer("TB-1", []), tracer("TB-2", ["TB-1"])] };
    }
    if (agentType === "pairingbuddy:lens") {
      lensPrompts.push(prompt);
      return { findings: [] };
    }
    if (agentType === "pairingbuddy:runner") return relayed;
    return {};
  };

  await runScript(STAGE, { args: ARGS, agent: declaring });

  const dependencyTruth = lensPrompts.find((prompt) => prompt.includes("<lens>\n\"dependency-truth\"\n</lens>"));
  assert.ok(dependencyTruth, "the stage sent a prompt to the dependency-truth lens");
  const subject = /<subject>\n([\s\S]*?)\n<\/subject>/.exec(dependencyTruth)[1];
  assert.match(subject, /"depends_on":\s*\[\s*"TB-1"\s*\]/, "the lens subject carries TB-2's declared dependency on TB-1");
});
