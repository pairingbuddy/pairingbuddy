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
