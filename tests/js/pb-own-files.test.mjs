// pb's own state folder (.pairingbuddy/) is never the project's files: what pb writes there during a run never counts
// against the code, whether or not the project ignores the folder in git. Live: a passing suite was judged red because
// the run "left new files in the checkout", all of them pb's own run records under .pairingbuddy/run/.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { checkRedText, redChecks } from "../../shared-node/check-red.mjs";
import { headOf, remainingFiles, treeOfCommit, untrackedFiles, workingTreeOf } from "../../shared-node/checkpoint.mjs";
import { fullRunStanding } from "../../shared-node/full-suite.mjs";
import { mendSweep } from "../../shared-node/generated-files.mjs";

// An orders project that does not ignore .pairingbuddy/ in git.
function ordersRepo() {
  const root = mkdtempSync(join(tmpdir(), "pb-orders-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "feature");
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  git("config", "commit.gpgsign", "false");
  git("config", "core.excludesFile", "/dev/null");
  writeFileSync(join(root, "orders.mjs"), "export const total = (orders) => orders.length;\n");
  git("add", ".");
  git("commit", "-q", "-m", "start");
  return root;
}

// What pb writes into its run folder while a suite runs: a waiter mark, a step's artifact, a runner's result.
const PB_RUN_WRITES = [".pairingbuddy/run/jobs/full.wait-1", ".pairingbuddy/run/task/artifacts/code-tdd-1-red.json", ".pairingbuddy/run/task/results/full.json"];

function writePbRunRecords(root) {
  for (const path of PB_RUN_WRITES) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), "{}\n");
  }
}

test("a passing run that writes into .pairingbuddy/run stays green, though the project does not ignore the folder", () => {
  const root = ordersRepo();
  const before = workingTreeOf(root);
  const green = { passed: true, head: "an older head", tree: before, runs: [{ runner: "js", exitCode: 0, timedOut: false }] };

  writePbRunRecords(root);

  assert.equal(workingTreeOf(root), before, "pb's run records are no part of the tree the suite ran on");
  assert.equal(workingTreeOf(root), treeOfCommit(root, headOf(root)), "a commit of the code holds the tree the suite ran on");
  assert.equal(fullRunStanding(green, headOf(root), workingTreeOf(root)), "green");
});

test("every tree check leaves pb's own files out: the dirty tree, the untracked files and a Mend's sweep", () => {
  const root = ordersRepo();
  writePbRunRecords(root);
  writeFileSync(join(root, "orders.test.mjs"), "// a file the run left\n");

  assert.deepEqual(remainingFiles(root), ["orders.test.mjs"]);
  assert.deepEqual(untrackedFiles(root), ["orders.test.mjs"]);
  const entries = [...PB_RUN_WRITES, "orders.test.mjs"].map((path) => ({ index: "?", worktree: "?", path }));
  assert.deepEqual(mendSweep({ entries, isGenerated: () => false, resolving: true }), { commit: ["orders.test.mjs"], left: [] });
});

test("a red check whose only cause is files the run left names those files, and no failing test", () => {
  const output = [
    ...Array.from({ length: 40 }, (_, i) => `tests/test_orders.py::test_total_${i} PASSED`),
    "The run left new files in the repo checkout; give the test that wrote them a temp working folder:",
    "  orders-cache/total.json",
    "======================== 2089 passed, 91 skipped in 40.12s ========================",
  ].join("\n");
  const checks = redChecks([{ runner: "pytest", argv: ["uv", "run", "pytest"], exitCode: 1, timedOut: false, excerpt: output }]);

  const text = checkRedText({ checks, cause: { known: false } });

  assert.match(text, /orders-cache\/total\.json/);
  assert.match(text, /2089 passed/);
});
