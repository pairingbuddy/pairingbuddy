import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Scenario coding-skill-doc: the coding skill tells the session about post-merge clean-up.

// skills/coding/SKILL.md names the pb clean-up step, cleanup.local, cleanup.remote_branch and the retarget-before-delete
// order, and structural skill tests still pass.
test("skill-describes-cleanup", () => {
  const skill = readFileSync(new URL("../../skills/coding/SKILL.md", import.meta.url), "utf8");

  assert.ok(skill.includes("pb unit cleanup"), "the skill names the pb clean-up step `pb unit cleanup`");
  assert.ok(skill.includes("`cleanup.local`"), "the skill names `cleanup.local`");
  assert.ok(skill.includes("`cleanup.remote_branch`"), "the skill names `cleanup.remote_branch`");
  assert.match(
    skill,
    /retargeted before its parent's branch is deleted/,
    "the skill says a stacked child's PR is retargeted before its parent's branch is deleted",
  );
});
