import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const agentsDir = new URL("../../agents/", import.meta.url);
const readAgent = (name) => readFileSync(new URL(`${name}.md`, agentsDir), "utf8");

const step3Section = (text) =>
  text.match(/^#{1,6}\s*step\s*3\b.*(?:\n(?!#{1,6}\s).*)*/im)?.[0] ?? "";

const designUxAgentNames = ["design-ux-explorer", "design-ux-visual-builder", "design-ux-gallery-generator"];

const inputSection = (text) =>
  text.match(/^## Input\b.*(?:\n(?!## ).*)*/m)?.[0] ?? "";

test("design-ux-explorer design-ux-visual-builder and design-ux-gallery-generator have no step 3 human review or AskUserQuestion", async (t) => {
  for (const name of designUxAgentNames) {
    await t.test(name, () => {
      const text = readAgent(name);

      assert.doesNotMatch(text, /AskUserQuestion/, `${name} still uses AskUserQuestion`);
      assert.doesNotMatch(step3Section(text), /human|review|approv|feedback|\bask/i, `${name} still has a Step 3 human review`);
    });
  }
});

test("each of the three design-ux agents describes the paths input rule and returns its result as a schema result", async (t) => {
  for (const name of designUxAgentNames) {
    await t.test(name, () => {
      const input = inputSection(readAgent(name));

      assert.match(input, /<paths>.*read only what the paths name/i, `${name} Input section does not state the read-only-what-paths-name rule`);
      assert.match(input, /return your result as StructuredOutput/i, `${name} Input section does not return its result as StructuredOutput`);
    });
  }
});

test("design agents map the handed exploration_name to {name}, and the explorer copes without opening answers", () => {
  for (const name of designUxAgentNames) {
    assert.match(inputSection(readAgent(name)), /`exploration_name`.*exploration.*`pb_key`/, `${name} does not explain exploration_name and pb_key`);
  }
  const explorer = readAgent("design-ux-explorer");

  assert.match(explorer, /no opening answers.*`direction\.json`.*`ambiguity`/i, "explorer has no fallback without opening answers");
  assert.match(explorer, /No human is reachable from a stage.*do not guess.*`ambiguity`/i, "explorer has no rule for open questions");
});

test("design-ux-explorer does not say its first action is asking the user", () => {
  const text = readAgent("design-ux-explorer");

  assert.match(text, /^###\s*OPENING ANSWERS\s*$/m, "explorer has no OPENING ANSWERS heading");
  assert.match(text, /\d\.\s*READ THE OPENING ANSWERS/, "explorer discovery loop does not start by reading the opening answers");
  assert.doesNotMatch(text, /\bask(s|ing)?\s+(the\s+)?(user|human)\b/i, "explorer still tells itself to ask the user");
  assert.doesNotMatch(text, /first\s+action/i, "explorer still names a first action");
});

const configText = readFileSync(new URL("../../contracts/agent-config.yaml", import.meta.url), "utf8");
const schemasDir = new URL("../../contracts/schemas/", import.meta.url);

const configBlock = (name) => {
  const start = configText.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `${name} is in agent-config.yaml`);
  return configText.slice(start + 1).split(/\n\n/)[0];
};
const frontmatterValue = (text, key) => text.match(new RegExp(`^${key}:\\s*(.+)$`, "m"))?.[1].trim();

test("the design-ux agents still match contracts agent-config and their schemas after the edits", async (t) => {
  const focusWarning = configText.match(/\*\*CRITICAL: Stay laser-focused[^\n]*\*\*/)?.[0];
  assert.ok(focusWarning, "agent-config.yaml holds the focus warning");

  for (const name of designUxAgentNames) {
    await t.test(name, () => {
      const text = readAgent(name);
      const block = configBlock(name);

      assert.equal(frontmatterValue(text, "name"), name, `${name} frontmatter name`);
      assert.equal(frontmatterValue(text, "model"), block.match(/^\s+model:\s*(\S+)/m)[1], `${name} model matches the config`);
      assert.equal(frontmatterValue(text, "color"), block.match(/^\s+color:\s*(\S+)/m)[1], `${name} color matches the config`);
      assert.equal(frontmatterValue(text, "skills"), block.match(/^\s+skills:\s*(.+)$/m)[1].trim(), `${name} skills match the config`);

      const wanted = [...block.matchAll(/heading:\s*"(## [^"]+)"/g)].map((m) => m[1]);
      const found = [...text.matchAll(/^## .+$/gm)].map((m) => m[0].trim()).filter((h) => wanted.includes(h));
      assert.deepEqual(found, wanted, `${name} has the configured sections in the configured order`);
      assert.ok(text.includes(focusWarning), `${name} carries the focus warning`);

      const schemas = [...block.matchAll(/schema:\s*(\S+\.schema\.json)/g)].map((m) => m[1]);
      assert.ok(schemas.length > 0, `${name} names schemas in the config`);
      for (const schema of schemas) {
        const parsed = JSON.parse(readFileSync(new URL(schema, schemasDir), "utf8"));
        assert.equal(typeof parsed, "object", `${schema} is a JSON schema`);
      }
    });
  }
});
