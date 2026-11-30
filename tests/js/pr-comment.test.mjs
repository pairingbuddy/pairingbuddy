// What pb may post as a pull request comment: only reviewer-facing text true while the PR is open, never a note
// about how the draft was made, who approved it, or what pb did.
import { test } from "node:test";
import assert from "node:assert/strict";

import { postableComment } from "../../shared-node/pr-comment.mjs";

test("a note about the draft's own making is never postable", () => {
  const note = "The figures come from the author's records and are not in the diff. The human approved this body and asked for it unchanged, so it is kept verbatim.";

  assert.equal(postableComment(note), null);
});

test("a reviewer-facing note true while the PR is open is postable, trimmed", () => {
  assert.equal(postableComment("  Merge after #12: it builds on that branch.\n"), "Merge after #12: it builds on that branch.");
});

test("no text or blank text is no comment", () => {
  assert.equal(postableComment(null), null);
  assert.equal(postableComment("   "), null);
});

test("the drafter and its skill say the coordination comment is for reviewers, never a note about the draft or its approval", async () => {
  const { readFileSync } = await import("node:fs");
  const RULE = "Coordination is posted on the pull request as the human, for reviewers only. Never put a note about how you wrote the draft, where its facts come from, who approved it, or what pb did: those are for no reviewer.";
  for (const file of ["agents/draft-pull-request.md", "skills/creating-pull-requests/SKILL.md"]) {
    assert.ok(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").replace(/\s+/g, " ").includes(RULE), file);
  }
});
