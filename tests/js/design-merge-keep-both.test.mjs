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

test("design-ux-explorer and design-ux-visual-builder keep legacy outputs and design_ux_result", () => {
  assert.fail("not implemented: design-ux-explorer and design-ux-visual-builder keep legacy outputs and design_ux_result");
});

test("every design agent Input section uses the exploration_name from the paths block", () => {
  assert.fail("not implemented: every design agent Input section uses the exploration_name from the paths block");
});

test("design-ux-explorer takes context from direction when the paths block has no opening answers", () => {
  assert.fail("not implemented: design-ux-explorer takes context from direction when the paths block has no opening answers");
});
