import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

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

test("every design agent Input section uses the exploration_name from the paths block", () => {
  assert.fail("not implemented: every design agent Input section uses the exploration_name from the paths block");
});

test("design-ux-explorer takes context from direction when the paths block has no opening answers", () => {
  assert.fail("not implemented: design-ux-explorer takes context from direction when the paths block has no opening answers");
});
