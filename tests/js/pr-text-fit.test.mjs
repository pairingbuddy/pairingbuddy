// A PR text that misses the format never ends a run: pb trims an over-long redraft itself, and format misses use no fix attempt.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fitBody } from "../../shared-node/pr-fit.mjs";
import { withDefectsForReview } from "../../shared-node/draft-defects.mjs";
import { lintDraft } from "../../shared-node/pr-lint.mjs";
import { readLedger } from "../../shared-node/ledger.mjs";
import { pb } from "./cli-repo-fixture.mjs";
import { CLEAN_TITLE, repoWithDrafts } from "./publish-fixture.mjs";

const words = (n, word = "word") => Array.from({ length: n }, (_, i) => `${word}${i}`).join(" ");
const bullets = (count) => Array.from({ length: count }, (_, i) => `- Change ${i} ${words(18)}.`).join("\n");
const LONG = `## Summary\n\nAdds the export button. ${words(20)}.\n\n## Changes\n\n${bullets(12)}\n\n## Verification\n\nThe full suite passed.\n`;
const count = (body) => lintDraft({ title: CLEAN_TITLE, body, diffLines: 1000, titleTemplate: "{type}: {summary}" }).failures.filter(({ rule }) => rule === "word-count");
const REDRAFT = "pr-draft.fix.g1.r2.a1";
const withRedraft = (body) => {
  const made = repoWithDrafts({ titles: { 1: CLEAN_TITLE }, body });
  writeFileSync(join(made.runDir, "task", "artifacts", `${REDRAFT}.json`), JSON.stringify({ pb_key: REDRAFT, title: CLEAN_TITLE, body, labels: [], base: "main", coordination: null }));
  return made;
};
const bodyOf = ({ runDir }) => readFileSync(join(runDir, "pr-body.md"), "utf8");
const lintOf = (made) => JSON.parse(pb(made.repo, "pr", "lint").stdout);

// The likely defects pb lists for review past the rework limits are what the human must see: the trim never cuts them.
test("fit-never-cuts-the-likely-defects-pb-lists-for-review", () => {
  const defects = Array.from({ length: 12 }, (_, i) => ({ gist: `Defect ${i} ${words(12, "why")} (src/f${i}.mjs:3)` }));

  const fitted = fitBody(withDefectsForReview(LONG, defects), (body) => count(body).length === 0);

  for (const { gist } of defects) assert.ok(fitted.includes(gist), gist);
});

test("fit-cuts-change-bullets-first-and-keeps-every-heading", () => {
  const fitted = fitBody(LONG, (body) => count(body).length === 0);

  assert.equal(count(fitted).length, 0);
  for (const heading of ["## Summary", "## Changes", "## Verification"]) assert.ok(fitted.includes(heading), heading);
  assert.ok(fitted.includes("Adds the export button.") && fitted.includes("The full suite passed."), "summary and verification stand");
  assert.ok(fitted.includes("- Change 0 ") && !fitted.includes("- Change 11 "), "bullets go from the end");
});

test("pr-lint-trims-an-over-long-redraft", () => {
  const made = withRedraft(LONG);

  const result = lintOf(made);

  assert.equal(result.ok, true, JSON.stringify(result.failures));
  assert.ok(result.trimmed.from > 250 && result.trimmed.to <= 250);
  assert.equal(count(bodyOf(made)).length, 0, "run/pr-body.md is the trimmed body");
});

test("pr-lint-sends-an-over-long-first-draft-back-with-the-cut-count", () => {
  const made = repoWithDrafts({ titles: { 1: CLEAN_TITLE }, body: LONG });

  const result = lintOf(made);

  const miss = result.failures.find(({ rule }) => rule === "word-count");
  assert.match(miss.message, /Cut at least \d+ words/);
  assert.equal(bodyOf(made), LONG, "the first draft gets one redraft to shorten itself");
});

test("rolling-back-a-lint-failed-redraft-uses-no-fix-attempt", () => {
  const made = withRedraft(LONG.replace("Adds the export button.", "Adds a seamless export button."));
  assert.equal(lintOf(made).ok, false, "the hype word stays after the trim");
  const done = pb(made.repo, "rollback", "--artifact", "--from", REDRAFT);

  assert.equal(done.code, 0, done.stderr);
  const printed = JSON.parse(done.stdout);
  assert.equal(printed.failedAttempts, 0);
  assert.equal(printed.stopped, false);
  assert.equal(readLedger(join(made.runDir, "task", "ledger.json")).fixes.rollbacks[0].kind, "lint");
});
