// A type someone already settled is never argued with or asked again, through the real CLI over real git (the rules:
// stated-type.test.mjs, unit-end pinned routes in light-mend.test.mjs). The human's answer at G:type, the approved plan's
// line, and the type pb knows for a task it wrote itself (a Mend) each settle the type: intake classifies nothing and
// G:type asks no one.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { execFileSync } from "./pb-in-process.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const outputOf = (result) => result.stderr + result.stdout;

// A generator's outputs left alone in the tree are its rebuild of what is committed: a stage's finish commits them when the
// generator's check says they are current, and puts them away only when it cannot say so (live, 2026-12-17: rebuilt
// bundles were swept).
function intakeAtFinish(check) {
  const repo = makeRepo();
  const ledger = readLedger(ledgerPath(repo));
  writeLedger(ledgerPath(repo), { ...ledger, taskType: null, task: "Add a cache\n\nType: new_feature (your answer at G:type)", stage: { name: "intake", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: [], gates: {}, tree: { at: {} } });
  writeFileSync(join(repo.dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ generated: [{ command: "node build.mjs", check, outputs: ["bundle-*.js"] }] }));
  writeFileSync(join(repo.dir, "bundle-intake.js"), "rebuilt\n");
  return repo;
}
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, encoding: "utf8" }).trim();

test("a stage's finish commits a generator's outputs left alone when its check says they are current", () => {
  const repo = intakeAtFinish("node -e process.exit(0)");

  const finished = pb(repo, "stage", "finish");

  assert.equal(finished.code, 0, outputOf(finished));
  assert.equal(git(repo, "status", "--porcelain", "--", "bundle-intake.js"), "");
  assert.match(git(repo, "log", "-1", "--format=%s"), /bundle-intake\.js/);
});

test("a stage's finish puts a generator's outputs away when its check says they are stale", () => {
  const repo = intakeAtFinish("node -e process.exit(1)");

  const finished = pb(repo, "stage", "finish");

  assert.equal(finished.code, 0, outputOf(finished));
  assert.deepEqual(readLedger(ledgerPath(repo)).leftovers.at(-1).paths, ["bundle-intake.js"]);
});

test("intake finishes on a task whose type the human stated, with no classification, and the run takes that type", () => {
  const repo = makeRepo();
  const ledger = readLedger(ledgerPath(repo));
  writeLedger(ledgerPath(repo), { ...ledger, taskType: null, task: "Add a cache\n\nType: new_feature (your answer at G:type)", stage: { name: "intake", status: "active", runId: "wf_1", attempt: 2, startedAt: null }, stages: [], gates: {} });

  const finished = pb(repo, "stage", "finish");

  assert.equal(finished.code, 0, outputOf(finished));
  assert.equal(readLedger(ledgerPath(repo)).taskType, "new_feature");
});
