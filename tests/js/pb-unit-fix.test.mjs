// A published branch that needs a fix (its CI failed): `pb unit fix` opens a unit on the branch for the same pull request.
// The unit's work is only the new commits, so the base is never rebased onto and publish pushes to the same PR.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { targetBranch } from "../../shared-node/publish.mjs";
import { env, makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim, viewEnv, FAKE_PR_URL } from "./gh-shim-fixture.mjs";

const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const commit = (repo, file) => {
  writeFileSync(join(repo.dir, file), `${file}\n`);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", `add ${file}`);
  return git(repo, "rev-parse", "HEAD");
};

function publishedBranch() {
  const repo = makeRepo({ openTask: false, remote: true });
  git(repo, "switch", "-q", "-c", "feat/x");
  const head = commit(repo, "x.txt");
  git(repo, "push", "-q", "-u", "origin", "feat/x");
  const gh = installGhShim();
  const withPr = (over = {}) => gh.env(viewEnv({ head: "feat/x", base: "main", state: "OPEN", headRefOid: head, ...over }));
  return { repo, head, withPr, pbPr: (extra, ...args) => pbWithEnv(repo, withPr(extra), ...args) };
}

describe("unit fix", () => {
  test("opens a unit for the branch's open PR, whose base pb leaves alone", () => {
    const { repo, head, pbPr } = publishedBranch();

    const early = commit(repo, "early.txt"); // a fix already committed before the unit opens
    const opened = pbPr({}, "unit", "fix");
    const status = pbPr({}, "unit", "status");

    assert.equal(opened.code, 0, opened.stderr);
    const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
    assert.deepEqual([unit.branch, unit.base, unit.baseSha, unit.pr, unit.fixOf], ["feat/x", "main", head, { url: FAKE_PR_URL, commented: true }, FAKE_PR_URL]);
    assert.equal(status.code, 0, status.stderr);
    assert.deepEqual(JSON.parse(status.stdout), { ok: true, status: "current", base: "main", baseSha: head, adopted: [early] });
    assert.equal(targetBranch({ pr: { base_branch: "develop" } }, unit), "main", "the PR keeps its own base");
  });
});
