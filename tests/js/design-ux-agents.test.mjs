import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const agentsDir = new URL("../../agents/", import.meta.url);
const readAgent = (name) => readFileSync(new URL(`${name}.md`, agentsDir), "utf8");

test("design-ux-explorer design-ux-visual-builder and design-ux-gallery-generator have no step 3 human review or AskUserQuestion", () => {
  const names = ["design-ux-explorer", "design-ux-visual-builder", "design-ux-gallery-generator"];
  const humanStep3 = /step\s*3[^\n]*(human|review|approv|feedback|ask)/i;

  for (const name of names) {
    const text = readAgent(name);

    assert.doesNotMatch(text, /AskUserQuestion/, `${name} still uses AskUserQuestion`);
    assert.doesNotMatch(text, humanStep3, `${name} still has a Step 3 human review`);
  }
});

test("each of the three design-ux agents describes the paths input rule and returns its result as a schema result", () => {
  assert.fail("not implemented: agents-describe-paths-input-and-structured-output");
});

test("design-ux-explorer does not say its first action is asking the user", () => {
  assert.fail("not implemented: explorer-no-first-ask-the-user");
});

test("the design-ux agents still match contracts agent-config and their schemas after the edits", () => {
  assert.fail("not implemented: design-agents-match-config");
});
