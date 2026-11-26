// Task 114: findings from different lenses at the same place become one entry with one outcome, and every cut gist is marked.
import { test } from "node:test";
import assert from "node:assert/strict";

import { renderReport } from "../../shared-node/report.mjs";
import { taskRuns } from "../../shared-node/task-runs.mjs";
import { CHANGED, KEPT_FILES } from "../../mod/fixtures/ended-task/index.ts";
import { sectionOf } from "./report-fixture.mjs";

// The kept runs as the mod reads them (readKeptRun in mod/inputs.ts): one per folder, its returns as calls.
function keptRuns(files) {
  const byRun = new Map();
  for (const [path, value] of Object.entries(files)) {
    const [, runId, rest] = /reports\/runs\/([^/]+)\/(.+)$/.exec(path);
    const run = byRun.get(runId) ?? { calls: [] };
    if (rest === "ledger.json") run.ledger = value;
    else if (rest === "kept.json") Object.assign(run, { unit: value.unit ?? null, endedAt: value.endedAt, prUrl: value.prUrl });
    else run.calls.push({ input: value });
    byRun.set(runId, run);
  }
  return [...byRun.values()];
}

const RUNS = taskRuns({ ledger: null, kept: keptRuns(KEPT_FILES) });

const lens = (item, findings) => ({ input: { pb_key: `code-safety-net.lens.${item}.r1.a1`, ambiguity: null, findings } });
const said = (title, where) => ({ rule: "", severity: "low", kind: "drift", title, claim: `${title}.`, where });

test("same-place-findings-merge-to-one", () => {
  const calls = [
    lens("code", [said("Empty order returns int 0", "cart.py:11")]),
    lens("tests", [said("No test pins the empty order total", "cart.py:11")]),
  ];

  const html = renderReport({ runs: [{ ...RUNS[0], calls }, RUNS[1]], spawns: [], changed: CHANGED.map(({ path }) => path), commits: [] });
  const review = sectionOf(html, "REVIEW");

  assert.equal(review.split("cart.py:11").length - 1, 1, `the two lenses' findings at cart.py:11 show once, got ${review}`);
  assert.equal((review.match(/<li>/g) ?? []).length, 1, `one entry in REVIEW, got ${review}`);
  assert.ok(review.includes("Empty order returns int 0"), "it is shown under the gist said first");
});
test("merged-finding-has-single-outcome", () => {
  assert.fail("not implemented: a merged finding never shows both 'fixed' and 'left as is'; the issue count and the fixed and left-as-is counts match the merged entries");
});

test("cut-gist-ends-with-ellipsis-at-80", () => {
  assert.fail("not implemented: a finding gist cut at the 80-column pane width ends with an ellipsis, as it already does at 60 columns");
});
