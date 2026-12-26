import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { blockOf, keyInPrompt, runScript } from "./harness.mjs";

// JSON.parse keeps only the last of a repeated key, so the text itself is scanned.
function repeatedKeys(json) {
  const open = [];
  const repeated = [];
  for (const [token, string, colon] of json.matchAll(/("(?:\\.|[^"\\])*")(\s*:)?|[{}]/g)) {
    if (token === "{") open.push(new Set());
    else if (token === "}") open.pop();
    else if (colon) {
      const key = JSON.parse(string);
      if (open.at(-1).has(key)) repeated.push(key);
      open.at(-1).add(key);
    }
  }
  return repeated;
}

test("stages contract repeats no key in any object", () => {
  const sut = ["../../contracts/stages.json", "../../shared-node/stages-contract.mjs"];

  const repeated = sut.map((path) => [path, repeatedKeys(readFileSync(new URL(path, import.meta.url), "utf8"))]);

  assert.deepEqual(repeated, sut.map((path) => [path, []]), "a repeated key silently drops the earlier value");
});

// The outputs of one agent-config.yaml entry, as { output name: { field: value } }.
function configOutputs(agent) {
  const config = readFileSync(new URL("../../contracts/agent-config.yaml", import.meta.url), "utf8");
  const entry = config.split(`\n  ${agent}:\n`)[1];
  const block = entry.split("\n    outputs:\n")[1].split("\n    sections:")[0];
  const outputs = {};
  let output;
  for (const [, indent, key, value] of block.matchAll(/^( +)(\w+):(?: (.+))?$/gm)) {
    if (indent.length === 6) output = outputs[key] = {};
    else output[key] = value;
  }
  return outputs;
}

test("design-ux-explorer and design-ux-visual-builder keep legacy outputs and design_ux_result", () => {
  const designUxResult = { schema: "design-ux-result.schema.json", return_only: "true" };
  const sut = ["design-ux-explorer", "design-ux-visual-builder"];

  const outputs = sut.map(configOutputs);

  assert.deepEqual(
    outputs,
    [
      {
        domain_spec: { schema: "domain-spec.schema.json", file: ".pairingbuddy/design-ux/{name}/domain-spec.json" },
        design_ux_result: designUxResult,
      },
      {
        design_system_config: { schema: "design-system-config.schema.json", file: ".pairingbuddy/design-ux/{name}/config.json" },
        design_ux_result: designUxResult,
      },
    ],
    "a run with no paths block writes the legacy file, and a run with one returns design_ux_result",
  );
});

test("every design agent Input section uses the exploration_name from the paths block", async () => {
  const sut = fileURLToPath(new URL("../../workflows/design-ux.js", import.meta.url));
  const agents = ["design-ux-explorer", "design-ux-visual-builder", "design-ux-gallery-generator"];
  const stateFolder = "`{state_dir}` below is the design state folder the paths name, or `.pairingbuddy/design-ux` when they name none";
  const finished = JSON.stringify({ ok: true, finished: true });
  const standIn = async (prompt, opts) => {
    const pb_key = keyInPrompt(prompt);
    if (opts.agentType !== "pairingbuddy:runner") return { pb_key, ambiguity: "", notes: "", commit_subject: "", files_changed: [] };
    const count = Math.max(1, (/<commands>\n([\s\S]*?)\n<\/commands>/.exec(prompt)?.[1] ?? "").split("\n").filter(Boolean).length);
    return { pb_key, cli_exit_code: 0, cli_output: finished, pb_ran: count, pb_docs: Array(count).fill(JSON.parse(finished)) };
  };
  const args = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "one look" }, explorations: [{ name: "calm" }] };

  const { calls } = await runScript(sut, { args, agent: standIn });

  const rules = agents.map((agent) => {
    const call = calls.find(({ opts }) => opts.agentType === `pairingbuddy:${agent}`);
    const doc = readFileSync(new URL(`../../agents/${agent}.md`, import.meta.url), "utf8");
    const input = doc.split("\n## Input\n")[1].split("\n## ")[0];
    const pathsRule = input.split("\n").find((line) => line.startsWith("- With a `<paths>` block")) ?? "";
    return [agent, JSON.parse(blockOf(call.prompt, "paths")), pathsRule.includes("`exploration_name` is the "), pathsRule.includes(stateFolder)];
  });
  assert.deepEqual(
    rules,
    agents.map((agent) => [agent, { exploration_name: "calm" }, true, true]),
    "the paths block holds only exploration_name, so each agent must say what it names and where the state folder then is",
  );
});

test("design-ux-explorer takes context from direction when the paths block has no opening answers", () => {
  const sut = readFileSync(new URL("../../agents/design-ux-explorer.md", import.meta.url), "utf8");

  const section = sut.split("\n### OPENING ANSWERS\n")[1].split("\n### ")[0];
  const rule = section.split("\n").find((line) => line.includes("`<paths>`") && line.includes("no opening answers")) ?? "";

  assert.deepEqual(
    ["`direction.json`", "context", "`ambiguity`"].filter((part) => !rule.includes(part)),
    [],
    "with a paths block and no opening answers, the context comes from direction.json and an open question goes in ambiguity",
  );
});
