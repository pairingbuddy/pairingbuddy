// Task 114: findings from different lenses at the same place become one entry with one outcome, and every cut gist is marked.
import { test } from "node:test";
import assert from "node:assert/strict";

import { renderReport } from "../../shared-node/report.mjs";
import { lensRound, lensLines } from "../../shared-node/lens-round.mjs";
import { buildLabel } from "../../shared-node/labels.mjs";
import { buildKey } from "../../shared-node/keys.mjs";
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
  const stage = "code-safety-net";
  const ledger = { v: 1, stage: { name: stage, status: "done", runId: "run-1", attempt: 1, startedAt: null }, stages: [], fixes: { rollbacks: [] }, stop: null };
  const spawn = (role, item, round = 1) => ({ kind: "workflow_agent", name: buildLabel({ stage, phase: null, role, item, round }) });
  const call = (role, item, round, fields) => ({ input: { pb_key: buildKey({ stage, role, item, round, attempt: 1 }), ...fields } });
  const calls = [
    // The code lens finds two things; the tests lens finds one of them again, in other words.
    call("lens", "code", 1, { findings: [{ where: "cart.py:11", title: "Empty order returns int 0", claim: "Empty order returns int 0." }, { where: "cart.py:30", title: "Tax is rounded twice", claim: "Tax is rounded twice." }] }),
    // A high finding no refuter was sent is past the cut: the review's fix is not given it.
    call("lens", "tests", 1, { findings: [{ where: "cart.py:11", title: "No test pins the empty order total", claim: "No test pins the empty order total.", severity: "high" }] }),
    call("refuter", "code-2", 1, { finding_id: "code-2", verdict: "survives" }),
    // The kept fix answers every finding that stands.
    call("fix", "g1", 2, { ambiguity: "none", commit_subject: "fix it", approach: "change the code", files_changed: ["cart.py"] }),
    call("course-checker", "g1", 2, { finding_id: "code-1", verdict: "better" }),
  ];
  const spawns = [spawn("lens", "code"), spawn("lens", "tests"), spawn("fix", "g1", 2), spawn("course-checker", "g1", 2)];

  const round = lensRound({ ledger, calls, spawns, ended: true });

  const atCart11 = round.findings.filter(({ where }) => where === "cart.py:11");
  assert.equal(atCart11.length, 1, `the two lenses' findings at cart.py:11 are one entry, got ${JSON.stringify(round.findings)}`);
  assert.equal(atCart11[0].word, "left as is", "the merged entry shows one outcome, the most open of its findings, not 'fixed'");
  assert.deepEqual(round.findings.map(({ word }) => word), ["left as is", "fixed"], "each merged entry carries exactly one outcome");
  assert.ok(
    lensLines(round, 200).some(({ text }) => text === "2 issues found · 1 fixed · 1 left as is"),
    `the counts match the merged entries: ${JSON.stringify(lensLines(round, 200))}`,
  );
});

test("cut-gist-ends-with-ellipsis-at-80", () => {
  const stage = "code-safety-net";
  const ledger = { v: 1, stage: { name: stage, status: "done", runId: "run-1", attempt: 1, startedAt: null }, stages: [], fixes: { rollbacks: [] }, stop: null };
  const title = "The empty order total comes back as an int where every other total is a decimal string";
  const spawns = [{ kind: "workflow_agent", name: buildLabel({ stage, phase: null, role: "lens", item: "code", round: 1 }) }];
  const calls = [{ input: { pb_key: buildKey({ stage, role: "lens", item: "code", round: 1, attempt: 1 }), findings: [{ where: "cart.py:11", title, claim: `${title}.` }] } }];

  const round = lensRound({ ledger, calls, spawns, ended: true });
  const gistLine = (columns) => lensLines(round, columns).find(({ text }) => text.includes("The empty order total"));

  const at60 = gistLine(60);
  const at80 = gistLine(80);

  assert.ok(at60.text.endsWith("…"), `the gist cut at 60 columns ends with an ellipsis, got ${at60.text}`);
  assert.ok(at80.text.length <= 80, `the line fits 80 columns, got ${at80.text.length}: ${at80.text}`);
  assert.ok(at80.text.endsWith("…"), `the gist cut at 80 columns ends with an ellipsis, got ${at80.text}`);
});
