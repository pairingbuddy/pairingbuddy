// The test repos are copies of a seed built once per test process (makeRepo) and of a publishable unit built once per
// option set (publishableUnit). Each copy must be its own repo with its own origin, as a fresh one was.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { env, makeRepo } from "./cli-repo-fixture.mjs";
import { publishableUnit, publishUnit, remoteRef } from "./publishable-unit-fixture.mjs";

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" }).trim();

describe("makeRepo copies", () => {
  test("each repo is its own: a commit in one is not in the next", () => {
    const first = makeRepo();
    writeFileSync(join(first.dir, "b.txt"), "b\n");
    git(first.dir, "add", "b.txt");
    git(first.dir, "commit", "-q", "-m", "b");

    const second = makeRepo();

    assert.notEqual(second.dir, first.dir);
    assert.equal(existsSync(join(second.dir, "b.txt")), false, "the second repo has no b.txt");
    assert.equal(git(second.dir, "log", "--format=%s").split("\n").length, 1, "the second repo has only the seed commit");
  });

  test("a repo with a remote pushes to its own bare origin, not another repo's", () => {
    const first = makeRepo({ openTask: false, remote: true });
    const second = makeRepo({ openTask: false, remote: true });
    writeFileSync(join(first.dir, "b.txt"), "b\n");
    git(first.dir, "add", "b.txt");
    git(first.dir, "commit", "-q", "-m", "b");

    git(first.dir, "push", "-q", "origin", "main");

    assert.equal(git(first.dir, "remote", "get-url", "origin"), first.remoteDir, "the origin is the repo's own remote");
    assert.equal(git(second.dir, "remote", "get-url", "origin"), second.remoteDir);
    assert.equal(git(first.dir, "--git-dir", second.remoteDir, "rev-parse", "main"), git(second.dir, "rev-parse", "HEAD"), "the other remote did not move");
    assert.equal(git(second.dir, "rev-parse", "--abbrev-ref", "origin/HEAD"), "origin/main", "origin/HEAD is set in a copy too");
  });

  test("the ledger and test-config are the call's own, whatever the earlier call asked for", () => {
    const first = makeRepo({ ledger: { task: "first task" }, configGlobs: ["a.json"] });
    const second = makeRepo({ ledger: { task: "second task" } });

    assert.equal(first.ledger().task, "first task");
    assert.equal(second.ledger().task, "second task");
    assert.equal(existsSync(join(second.dir, ".pairingbuddy", "git-config.json")), false, "no config_globs asked, no git-config.json");
    assert.match(readFileSync(join(first.dir, ".pairingbuddy", "git-config.json"), "utf8"), /a\.json/);
  });
});

describe("publishableUnit copies", () => {
  test("publishing one unit leaves another with the same options unpublished", () => {
    const first = publishableUnit();
    const second = publishableUnit();

    const { result } = publishUnit(first);

    assert.equal(result.code, 0, result.stderr);
    assert.notEqual(second.repo.dir, first.repo.dir);
    assert.equal(remoteRef(first.repo, `refs/heads/${first.branch}`), first.head, "the first unit is pushed");
    assert.equal(remoteRef(second.repo, `refs/heads/${second.branch}`), null, "the second unit's remote is untouched");
    assert.ok(existsSync(join(second.repo.dir, ".pairingbuddy", "run", "unit.json")), "the second unit is still open");
    assert.equal(second.runDir, join(second.repo.dir, ".pairingbuddy", "run"), "runDir is the copy's own");
  });

  test("a returned value changed by one test does not reach the next copy", () => {
    const first = publishableUnit();
    first.recorded.push("changed");

    const second = publishableUnit();

    assert.equal(second.recorded.includes("changed"), false);
  });
});
