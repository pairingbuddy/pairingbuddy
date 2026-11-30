// With no human, a session's own doubt about the step pb names never holds the run: the coding skill says to set it aside
// with pb question add and take the step. The Stop hook backs it up (run-hooks.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

test("the coding skill says a doubt about pb's next step is set aside and the step taken, under the auto policy", () => {
  const skill = readFileSync(join(ROOT, "skills", "coding", "SKILL.md"), "utf8");

  assert.match(skill, /doubt[^.\n]*next step pb names[^\n]*pb question add[^\n]*take the step/i);
});
