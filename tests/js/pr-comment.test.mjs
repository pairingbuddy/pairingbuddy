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

// Known findings are fixed in the unit or listed in the body's Findings section, which the human already sees: a comment
// that points reviewers at them is never posted. Each phrasing the drafter has used or could use, live 2026-12-16 first.
const FINDINGS_NUDGES = [
  "The skill and retry gaps listed under Findings are known. Please check them before merging.",
  "Known gaps: the retry path is untested.",
  "There are known issues with the export; see Findings.",
  "Please review the findings before merging.",
  "Please check the known limitations before you merge.",
  "See the Findings section for open problems.",
  "Two findings are noted in the body; please look at them.",
];

for (const nudge of FINDINGS_NUDGES) {
  test(`a comment pointing reviewers at known findings is never postable: ${nudge}`, () => {
    assert.equal(postableComment(nudge), null);
  });
}

// What coordination is for still posts: true only while the pull request is open, for reviewers.
const COORDINATION_NOTES = [
  "Merge after #12: it builds on that branch.",
  "Touches the report table; tell the reports team before merging.",
  "Please wait for the 1.4 release before merging.",
  "Stacked on #40; review that one first.",
];

for (const note of COORDINATION_NOTES) {
  test(`a reviewer-facing note true while the PR is open still posts: ${note}`, () => {
    assert.equal(postableComment(note), note);
  });
}

test("the drafter and its skill draft a comment only when the human wants one, and never one about known findings", async () => {
  const { readFileSync } = await import("node:fs");
  const RULE = "Draft coordination only when the human wants a comment, in their own words in the task, the guidance or a redo note. Never draft one that points reviewers at known gaps, issues or findings: those are fixed in the unit or listed in the body's Findings section, which the human already sees.";
  for (const file of ["agents/draft-pull-request.md", "skills/creating-pull-requests/SKILL.md"]) {
    assert.ok(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").replace(/\s+/g, " ").includes(RULE), file);
  }
});
