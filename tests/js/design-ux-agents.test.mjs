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

test("design-ux-explorer does not say its first action is asking the user", () => {
  const text = readAgent("design-ux-explorer");

  assert.match(text, /^###\s*OPENING ANSWERS\s*$/m, "explorer has no OPENING ANSWERS heading");
  assert.match(text, /\d\.\s*READ THE OPENING ANSWERS/, "explorer discovery loop does not start by reading the opening answers");
  assert.doesNotMatch(text, /\bask(s|ing)?\s+(the\s+)?(user|human)\b/i, "explorer still tells itself to ask the user");
  assert.doesNotMatch(text, /first\s+action/i, "explorer still names a first action");
});

test("the design-ux agents still match contracts agent-config and their schemas after the edits", () => {
  assert.fail("not implemented: design-agents-match-config");
});
