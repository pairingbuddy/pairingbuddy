import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

const rootPath = (relative) => fileURLToPath(new URL(`../../${relative}`, import.meta.url));
const STAGE_ORDER = ["design-domain", "design-build", "design-gallery"];
const RUNNER = "pairingbuddy:runner";
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "design a booking app" } };

const stageNamesIn = (node) => {
  if (Array.isArray(node)) return node.flatMap(stageNamesIn);
  if (node && typeof node === "object") {
    const own = typeof node.name === "string" && node.gate ? [node.name] : [];
    return [...own, ...Object.values(node).flatMap(stageNamesIn)];
  }
  return [];
};

test("the stage contract and workflows-src stages hold no design publish stage and an exploration starts none", async () => {
  const contractStages = stageNamesIn(JSON.parse(readFileSync(rootPath("contracts/stages.json"), "utf8")));
  const stageFiles = readdirSync(rootPath("workflows-src/stages")).map((file) => file.replace(/\.mjs$/, ""));
  const designPublish = (name) => name.startsWith("design") && /publish/.test(name);
  const agentTypes = [];

  for (const stage of STAGE_ORDER) {
    const agent = async (prompt, opts) => {
      const pb_key = opts.schema.properties.pb_key.enum[0];
      if (opts.agentType === RUNNER) {
        return { pb_key, cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, finished: true, committed: true }) };
      }
      return { pb_key, ambiguity: "", notes: "", commit_subject: "design: explore", files_changed: [] };
    };
    const { calls } = await runScript(rootPath(`workflows/${stage}.js`), { args: ARGS, agent });
    agentTypes.push(...calls.map(({ opts }) => opts.agentType));
  }

  assert.deepEqual(contractStages.filter(designPublish), [], "contracts/stages.json lists no design publish stage");
  assert.deepEqual(stageFiles.filter(designPublish), [], "workflows-src/stages has no design publish stage file");
  assert.deepEqual(agentTypes.filter((type) => /publish/.test(type)), [], "an exploration starts no publish agent");
});

test("design-domain design-build and design-gallery are listed in the stage contract with matching stage files", () => {
  const namesIn = (node) => {
    if (Array.isArray(node)) return node.flatMap(namesIn);
    if (node && typeof node === "object") {
      const own = typeof node.name === "string" ? [node.name] : [];
      return [...own, ...Object.values(node).flatMap(namesIn)];
    }
    return [];
  };
  const contractNames = namesIn(JSON.parse(readFileSync(rootPath("contracts/stages.json"), "utf8")));
  const sourceFiles = readdirSync(rootPath("workflows-src/stages")).map((file) => file.replace(/\.mjs$/, ""));

  const listed = STAGE_ORDER.filter((stage) => contractNames.includes(stage));
  const withSource = STAGE_ORDER.filter((stage) => sourceFiles.includes(stage));

  assert.deepEqual(listed, STAGE_ORDER, "contracts/stages.json lists design-domain, design-build and design-gallery in order");
  assert.deepEqual(withSource, STAGE_ORDER, "workflows-src/stages holds a stage file named for each");
});
