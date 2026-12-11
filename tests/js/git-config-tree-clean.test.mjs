import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { env, makeRepo, pb } from "./cli-repo-fixture.mjs";
import { gitConfigPath } from "./publish-fixture.mjs";
import { publishUnit, publishableUnit } from "./publishable-unit-fixture.mjs";

// Scenario: cli-first-use-and-fixture (CLI level, node:test against the real pb CLI in temp repos from cli-repo-fixture).

test("fixture seed has no worktrees entry and bootstrap keeps the tree clean", () => {
  const repo = makeRepo({ openTask: false, remote: true, staysAtRoot: true });
  const gitignorePath = join(repo.dir, ".gitignore");
  const seedLines = readFileSync(gitignorePath, "utf8").split("\n").map((line) => line.trim());
  assert.equal(
    seedLines.some((line) => /^\/?worktrees\/?$/.test(line)),
    false,
    `the seed .gitignore must not hold a worktrees entry, got ${JSON.stringify(seedLines)}`,
  );

  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");

  assert.equal(opened.code, 0, `pb unit open failed: ${opened.stderr}${opened.stdout}`);
  const status = execFileSync("git", ["status", "--porcelain"], { cwd: repo.dir, env: env(), encoding: "utf8" });
  assert.equal(status.trim(), "", `bootstrap must leave the tree clean, got: ${status}`);
  assert.equal(
    readFileSync(gitignorePath, "utf8").split("\n").map((line) => line.trim()).some((line) => /^\/?worktrees\/?$/.test(line)),
    false,
    "bootstrap must not write a worktrees entry into .gitignore",
  );
});

// Each caller is a pb entry point that loads git-config.json. It gets a repo whose git-config.json does not exist yet, so the
// command is the first to create it. The unit-based callers open a real unit first and then remove the config it wrote.
const unitRepoWithoutConfig = (repo) => {
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup pb unit open failed: ${opened.stderr}${opened.stdout}`);
  rmSync(join(repo.dir, ".pairingbuddy", "git-config.json"), { force: true });
  return repo;
};

const CALLERS = {
  "run open": () => {
    const repo = unitRepoWithoutConfig(makeRepo({ openTask: false, remote: true }));
    return { repo, run: () => pb(repo, "run", "open", "--kind", "code"), mustSucceed: false };
  },
  "unit open": () => {
    const repo = makeRepo({ openTask: false, remote: true, staysAtRoot: true });
    return { repo, run: () => pb(repo, "unit", "open", "--type", "feat", "--slug", "x"), mustSucceed: true };
  },
  publish: () => {
    const unit = publishableUnit({ approval: "tap" });
    rmSync(gitConfigPath(unit.repo), { force: true });
    return { repo: unit.repo, run: () => publishUnit(unit).result, mustSucceed: true, configLeftBehind: false };
  },
  "task end": () => {
    const repo = makeRepo({ remote: true, ledger: { taskType: "config_change", plan: { path: "", title: "" }, stage: { name: "code-safety-net", status: "done", runId: "wf_2", attempt: 1, startedAt: null }, stages: [{ name: "code-config", status: "done", attempt: 1 }, { name: "code-safety-net", status: "done", attempt: 1 }], gates: { "G:task-end": { source: "auto" } } } });
    return { repo, run: () => pb(repo, "task", "end"), mustSucceed: false };
  },
};

test("every loadGitConfig caller leaves the tree clean", () => {
  for (const [name, setup] of Object.entries(CALLERS)) {
    const { repo, run, mustSucceed, configLeftBehind = true } = setup();
    const gitignorePath = join(repo.dir, ".gitignore");
    const gitignoreBefore = readFileSync(gitignorePath, "utf8");
    assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "git-config.json")), false, `${name}: setup must leave no git-config.json`);

    const result = run();
    if (mustSucceed) assert.equal(result.code, 0, `${name} failed: ${result.stderr}${result.stdout}`);
    // A publish closes the unit and removes its worktree, which held the config it created.
    if (configLeftBehind) assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "git-config.json")), true, `${name} must have created git-config.json for the first time: ${result.stderr}`);
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: repo.dir, env: env(), encoding: "utf8" });
    assert.equal(status.trim(), "", `${name} must leave the tree clean, got: ${status}`);
    assert.equal(readFileSync(join(repo.dir, ".gitignore"), "utf8"), gitignoreBefore, `${name} must leave .gitignore unchanged`);
    assert.doesNotMatch(`${result.stderr}${result.stdout}`, /\.gitignore/, `${name} must not name .gitignore as dirty`);
  }
});
