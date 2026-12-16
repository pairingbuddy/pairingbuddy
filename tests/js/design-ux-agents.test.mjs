import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const agentsDir = new URL("../../agents/", import.meta.url);
const readAgent = (name) => readFileSync(new URL(`${name}.md`, agentsDir), "utf8");

const step3Section = (text) =>
  text.match(/^#{1,6}\s*step\s*3\b.*(?:\n(?!#{1,6}\s).*)*/im)?.[0] ?? "";

test("design-ux-explorer design-ux-visual-builder and design-ux-gallery-generator have no step 3 human review or AskUserQuestion", async (t) => {
  const names = ["design-ux-explorer", "design-ux-visual-builder", "design-ux-gallery-generator"];

  for (const name of names) {
    await t.test(name, () => {
      const text = readAgent(name);

      assert.doesNotMatch(text, /AskUserQuestion/, `${name} still uses AskUserQuestion`);
      assert.doesNotMatch(step3Section(text), /human|review|approv|feedback|\bask/i, `${name} still has a Step 3 human review`);
    });
  }
});

test("each of the three design-ux agents describes the paths input rule and returns its result as a schema result", async (t) => {
  const names = ["design-ux-explorer", "design-ux-visual-builder", "design-ux-gallery-generator"];

  for (const name of names) {
    await t.test(name, () => {
      const text = readAgent(name);

      assert.match(text, /<paths>/, `${name} does not describe the <paths> block input rule`);
      assert.match(text, /StructuredOutput/, `${name} does not return its result as StructuredOutput`);
    });
  }
});

test("design-ux-explorer does not say its first action is asking the user", () => {
  assert.fail("not implemented: explorer-no-first-ask-the-user");
});

test("the design-ux agents still match contracts agent-config and their schemas after the edits", () => {
  assert.fail("not implemented: design-agents-match-config");
});
