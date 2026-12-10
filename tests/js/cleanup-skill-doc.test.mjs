import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Scenario coding-skill-doc: the coding skill tells the session about post-merge clean-up.

// skills/coding/SKILL.md names the pb clean-up step, cleanup.local, cleanup.remote_branch and the retarget-before-delete
// order, and structural skill tests still pass.
test("skill-describes-cleanup", () => {
  const skill = readFileSync(new URL("../../skills/coding/SKILL.md", import.meta.url), "utf8");

  const expectedMentions = [
    [/pb unit cleanup/, "the skill names the pb clean-up step"],
    [/cleanup\.local/, "the skill names cleanup.local"],
    [/cleanup\.remote_branch/, "the skill names cleanup.remote_branch"],
    [
      /retarget[^\n]*before[^\n]*parent[^\n]*delet/i,
      "the skill says a stacked child is retargeted before the parent's branch is deleted",
    ],
  ];

  const missing = expectedMentions.filter(([pattern]) => !pattern.test(skill)).map(([, message]) => message);

  assert.deepEqual(missing, [], "the skill lacks these mentions");
});
