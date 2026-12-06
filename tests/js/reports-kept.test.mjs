// Scenario reports-survive-task-end: the reports folder is a kept location in R5's list of kept files.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { baseLedger, withIntake } from "./ledger-fixture.mjs";
import { ROOT, env, makeRepo, pb } from "./cli-repo-fixture.mjs";
import { evalGate, keepLocalThroughTap, readUnitRecord } from "./publish-fixture.mjs";
import { recordedAnswer, runTap } from "./tap-fixture.mjs";
import { FAKE_PR_URL, installGhShim } from "./gh-shim-fixture.mjs";
import { changeLedger, ledgerFile, publishRun, publishUnit } from "./publishable-unit-fixture.mjs";

const NET = "code-safety-net";
const REPORT_TEXT = "<!doctype html><title>Task 31</title><p>What changed, kept for the human.</p>\n";

// A repo whose task is finished, so `pb task end` is allowed to remove run/task.
function finishedRepo() {
  const repo = makeRepo({ configGlobs: ["**"] });
  const pairing = join(repo.dir, ".pairingbuddy");
  writeFileSync(join(repo.dir, ".gitignore"), ".pairingbuddy/\nworktrees/\n");
  execFileSync("git", ["add", ".gitignore"], { cwd: repo.dir, env: env() });
  execFileSync("git", ["commit", "-q", "-m", "ignore state"], { cwd: repo.dir, env: env() });
  const configText = readFileSync(join(pairing, "test-config.json"), "utf8");
  writeLedger(join(pairing, "run", "task", "ledger.json"), withIntake({
    ...baseLedger(),
    plan: { path: "", title: "" },
    seq: repo.ledger().seq,
    sha: repo.ledger().sha,
    configHash: createHash("sha256").update(configText).digest("hex"),
    stage: { name: NET, status: "done", runId: "wf_2", attempt: 1, startedAt: null },
    stages: [{ name: "code-config", status: "done", attempt: 1 }, { name: NET, status: "done", attempt: 1 }],
    gates: { "G:task-end": { source: "auto" } },
  }));
  return { repo, pairing };
}

describe("reports-survive-task-end", () => {
  test("task-end-keeps-reports-folder", () => {
    const { repo, pairing } = finishedRepo();
    mkdirSync(join(pairing, "reports"), { recursive: true });
    const reportPath = join(pairing, "reports", "2026-11-04-101500-task-31.html");
    writeFileSync(reportPath, REPORT_TEXT);

    const result = pb(repo, "task", "end");

    assert.equal(result.code, 0, result.stderr);
    assert.equal(existsSync(join(pairing, "run", "task")), false, "run/task is removed");
    assert.equal(existsSync(reportPath), true, "the report file survives");
    assert.equal(readFileSync(reportPath, "utf8"), REPORT_TEXT, "the report content is unchanged");
  });

  // The report of a whole task reads the ended runs back: pb task end keeps the run's ledger and returns under reports/runs/<runId>/.
  test("task-end-keeps-the-run-it-ends", () => {
    const { repo, pairing } = finishedRepo();
    const taskDir = join(pairing, "run", "task");
    writeLedger(join(taskDir, "ledger.json"), { ...repo.ledger(), runId: "code-run-1" });
    const ledgerText = readFileSync(join(taskDir, "ledger.json"), "utf8");
    const scenariosReturn = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1.json";
    writeFileSync(join(taskDir, "artifacts", scenariosReturn), '{"scenarios":[]}');

    const result = pb(repo, "task", "end");

    assert.equal(result.code, 0, result.stderr);
    const kept = join(pairing, "reports", "runs", "code-run-1");
    assert.equal(readFileSync(join(kept, "ledger.json"), "utf8"), ledgerText, "the ended run's ledger is kept as it was");
    assert.equal(readFileSync(join(kept, "artifacts", scenariosReturn), "utf8"), '{"scenarios":[]}', "its returns are kept too");
  });

  // The code run and the publish run that follows it are told to be one task by the unit both name.
  test("task-end-names-the-unit-of-the-kept-run", () => {
    const { repo, pairing } = finishedRepo();
    writeLedger(join(pairing, "run", "task", "ledger.json"), { ...repo.ledger(), runId: "code-run-2" });
    const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
    writeFileSync(join(pairing, "run", "unit.json"), JSON.stringify({ branch: "feat/order-total", base: "main", baseSha, tasks: [], commits: [] }));

    const result = pb(repo, "task", "end");

    assert.equal(result.code, 0, result.stderr);
    const kept = JSON.parse(readFileSync(join(pairing, "reports", "runs", "code-run-2", "kept.json"), "utf8"));
    assert.deepEqual({ ...kept, endedAt: undefined }, { unit: `feat/order-total ${baseSha}`, endedAt: undefined });
    assert.ok(Number.isFinite(Date.parse(kept.endedAt)), `it says when the run ended, got ${kept.endedAt}`);
  });

  test("kept-files-lists-reports-in-docs-and-skill", () => {
    const REPORTS = ".pairingbuddy/reports/";
    const KEPT_NEIGHBOURS = ["test-config.json", "doc-config.json", "human-guidance.json"];
    const skill = readFileSync(join(ROOT, "skills/coding/SKILL.md"), "utf8").split("\n");
    const claude = readFileSync(join(ROOT, "CLAUDE.md"), "utf8").split("\n");
    const headingIndex = skill.findIndex((l) => l.startsWith("### State File Management"));
    assert.notEqual(headingIndex, -1, "skills/coding/SKILL.md has a '### State File Management' heading");
    const section = skill.slice(headingIndex);
    const places = {
      "the _cleanup_state_files row of skills/coding/SKILL.md": skill.find((l) => l.startsWith("| `_cleanup_state_files()`")),
      "the delete step of State File Management in skills/coding/SKILL.md": section.find((l) => /^\d+\. Delete all `\.pairingbuddy\/\*\.json`/.test(l)),
      "the 'State is cleaned' line of CLAUDE.md": claude.find((l) => l.includes("State is cleaned at task start")),
    };

    for (const [where, sentence] of Object.entries(places)) {
      assert.ok(sentence, `${where} exists`);
      assert.ok(sentence.includes(REPORTS), `${where} names ${REPORTS} as kept`);
      for (const name of KEPT_NEIGHBOURS) assert.ok(sentence.includes(name), `${where} still names ${name}`);
    }
  });
});

// Scenario run-reports-survive-worktree-removal: reports are written to the root checkout's .pairingbuddy/.
const RUN_ID = "code-run-wt";

// A unit opened by the real pb unit open, so repo.dir is its worktree and repo.rootDir the root checkout (on main), with a
// finished code run in the worktree whose ledger and one return are the run report pb task end keeps.
function finishedRunInWorktree() {
  const repo = makeRepo({ openTask: false, remote: true, configGlobs: ["**"] });
  const opened = pb(repo, "unit", "open", "--type", "chore", "--slug", "export");
  assert.equal(opened.code, 0, `unit open: ${opened.stderr}`);
  const pairing = join(repo.dir, ".pairingbuddy");
  const taskDir = join(pairing, "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  const configText = readFileSync(join(pairing, "test-config.json"), "utf8");
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, withIntake({
    ...baseLedger(),
    runId: RUN_ID,
    plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"),
    stage: { name: NET, status: "done", runId: "wf_2", attempt: 1, startedAt: null },
    stages: [{ name: "code-config", status: "done", attempt: 1 }, { name: NET, status: "done", attempt: 1 }],
    gates: { "G:task-end": { source: "auto" } },
  }));
  writeFileSync(join(taskDir, "artifacts", "code-config.fix.-.r1.a1.json"), '{"scenarios":[]}');
  return { repo, ledgerText: readFileSync(ledgerPath, "utf8") };
}

const keptRunIn = (checkout) => join(checkout, ".pairingbuddy", "reports", "runs", RUN_ID);

test("reports-written-in-root-pairingbuddy", () => {
  const { repo, ledgerText } = finishedRunInWorktree();
  assert.notEqual(repo.rootDir, undefined, "setup: pb unit open made a worktree, so the repo works in it and keeps the root as rootDir");

  const result = pb(repo, "task", "end");

  assert.equal(result.code, 0, result.stderr);
  assert.equal(readFileSync(join(keptRunIn(repo.rootDir), "ledger.json"), "utf8"), ledgerText, "the run's report is under the root checkout's .pairingbuddy/");
  assert.equal(existsSync(keptRunIn(repo.dir)), false, "no copy of it is under the worktree's .pairingbuddy/");
});

test("reports-remain-after-unit-end-removes-worktree", () => {
  const { repo } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const { runId } = JSON.parse(readFileSync(ledgerFile(repo), "utf8"));
  assert.equal(worktree, repo.dir, "setup: the publish run runs in the worktree pb unit open made");
  assert.ok(existsSync(worktree), "setup: the worktree exists before the unit ends");

  keepLocalThroughTap(repo);

  assert.equal(existsSync(worktree), false, "unit end removed the worktree");
  const kept = join(repo.rootDir, ".pairingbuddy", "reports", "runs", runId);
  assert.equal(JSON.parse(readFileSync(join(kept, "ledger.json"), "utf8")).kind, "publish", "the ended run's ledger is still in the root's .pairingbuddy/");
  assert.ok(existsSync(join(kept, "kept.json")), "its kept.json is still there too");
});

test("ended-run-reports-remain-after-worktree-removal", () => {
  const { repo, ledgerText } = finishedRunInWorktree();
  const worktree = repo.dir;
  const result = pb(repo, "task", "end");
  assert.equal(result.code, 0, `setup: pb task end from the worktree: ${result.stderr}`);

  execFileSync("git", ["worktree", "remove", "--force", worktree], { cwd: repo.rootDir, env: env() });

  assert.equal(existsSync(worktree), false, "the worktree directory no longer exists");
  assert.equal(readFileSync(join(keptRunIn(repo.rootDir), "ledger.json"), "utf8"), ledgerText, "the ended run's ledger is still in the root's .pairingbuddy/");
  assert.equal(readFileSync(join(keptRunIn(repo.rootDir), "artifacts", "code-config.fix.-.r1.a1.json"), "utf8"), '{"scenarios":[]}', "its returns are still there too");
});

test("reports-kept-after-pb-publish-removes-worktree", () => {
  const unit = publishRun({ approve: true });
  const { repo } = unit;
  const runId = "publish-run-kept";
  changeLedger(repo, () => ({ runId }));
  const { branch, baseSha, worktree } = readUnitRecord(repo);
  assert.equal(worktree, repo.dir, "setup: the publish run runs in the worktree pb unit open made");

  const { result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  assert.equal(existsSync(worktree), false, "pb publish removed the unit's worktree");
  const kept = join(repo.rootDir, ".pairingbuddy", "reports", "runs", runId);
  assert.equal(JSON.parse(readFileSync(join(kept, "ledger.json"), "utf8")).kind, "publish", "the publish run's ledger is in the root's .pairingbuddy/reports/runs");
  const { endedAt: _endedAt, ...named } = JSON.parse(readFileSync(join(kept, "kept.json"), "utf8"));
  assert.deepEqual(named, { unit: `${branch} ${baseSha}`, prUrl: FAKE_PR_URL }, "its kept.json names the unit and the PR url");
});

test("reports-kept-after-keep-local-via-pb-publish", () => {
  const { repo } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const { runId } = JSON.parse(readFileSync(ledgerFile(repo), "utf8"));
  assert.equal(worktree, repo.dir, "setup: the publish run runs in the worktree pb unit open made");
  // The tap records keep local, but with run/ read-only its own cleanup finishes nothing, so pb publish has to.
  const { question } = evalGate(repo);
  const runDir = join(worktree, ".pairingbuddy", "run");
  chmodSync(runDir, 0o500);
  try {
    runTap(repo, recordedAnswer(repo, question, "keep local"), installGhShim().env(), { prints: true });
  } finally {
    chmodSync(runDir, 0o700);
  }
  assert.ok(existsSync(worktree), "setup: the tap left the unit's worktree for pb publish to finish");

  const result = pb(repo, "publish");

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).result, "kept-local", "pb publish finished the keep-local answer");
  assert.equal(existsSync(worktree), false, "the unit's worktree is gone");
  const kept = join(repo.rootDir, ".pairingbuddy", "reports", "runs", runId);
  assert.equal(JSON.parse(readFileSync(join(kept, "ledger.json"), "utf8")).kind, "publish", "the publish run's ledger is in the root's .pairingbuddy/reports/runs");
  assert.ok(existsSync(join(kept, "kept.json")), "its kept.json is there too");
});

test("reports-kept-after-publish-mode-none", () => {
  const unit = publishRun({ approve: true, publishMode: "none" });
  const { repo } = unit;
  const runId = "publish-run-none";
  changeLedger(repo, () => ({ runId }));
  const worktree = readUnitRecord(repo).worktree;
  assert.equal(worktree, repo.dir, "setup: the publish run runs in the worktree pb unit open made");

  const { gh, result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).result, "local", "publish mode none closes the unit without a push");
  assert.deepEqual(gh.calls(), [], "gh was not called");
  assert.equal(existsSync(worktree), false, "pb publish removed the unit's worktree");
  const kept = join(repo.rootDir, ".pairingbuddy", "reports", "runs", runId);
  assert.equal(JSON.parse(readFileSync(join(kept, "ledger.json"), "utf8")).kind, "publish", "the publish run's ledger is in the root's .pairingbuddy/reports/runs");
  assert.ok(existsSync(join(kept, "kept.json")), "its kept.json is there too");
});

test("report-keep-before-worktree-removal-when-run-from-worktree", () => {
  const unit = publishRun({ approve: true });
  const { repo } = unit;
  const runId = "publish-run-before-removal";
  changeLedger(repo, () => ({ runId }));
  const worktree = readUnitRecord(repo).worktree;
  assert.equal(worktree, repo.dir, "setup: pb publish runs with the worktree pb unit open made as its cwd");
  // With the folder holding the worktree read-only, git cannot delete it: the removal fails after the report is kept.
  const holder = dirname(worktree);
  chmodSync(holder, 0o500);
  let result;
  try {
    ({ result } = publishUnit(unit));
  } finally {
    chmodSync(holder, 0o700);
  }

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  const kept = join(repo.rootDir, ".pairingbuddy", "reports", "runs", runId);
  assert.equal(JSON.parse(readFileSync(join(kept, "ledger.json"), "utf8")).kind, "publish", "the report was kept in the root checkout before the worktree went");
  assert.equal(existsSync(join(worktree, ".pairingbuddy", "reports", "runs", runId)), false, "no copy of the report was written inside the worktree");
});
