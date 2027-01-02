// A published branch that needs a fix (its CI failed): `pb unit fix` opens a unit on the branch for the same pull request.
// The unit's work is only the new commits, so the base is never rebased onto and publish pushes to the same PR.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { execFileSync } from "./pb-in-process.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { targetBranch } from "../../shared-node/publish.mjs";
import { rewrittenBranch } from "../../shared-node/approval-carry.mjs";
import { publishFacts } from "../../shared-node/gates.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { env, makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim, viewEnv, FAKE_PR_URL } from "./gh-shim-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const fixBaseOf = (repo) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8")).fixBase;
const commit = (repo, file) => {
  writeFileSync(join(repo.dir, file), `${file}\n`);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", `add ${file}`);
  return git(repo, "rev-parse", "HEAD");
};

function publishedBranch() {
  const repo = makeRepo({ openTask: false, remote: true });
  git(repo, "switch", "-q", "-c", "feat/x");
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n"); // the test-config runner: a passing full suite
  git(repo, "add", "fake.mjs");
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
    assert.deepEqual(pbJson(status.stdout), { ok: true, status: "current", base: "main", baseSha: head, adopted: [early] });
    assert.equal(targetBranch({ pr: { base_branch: "develop" } }, unit), "main", "the PR keeps its own base");
  });

  // A task pb set aside in a drafted unit, owed again, is built as a fix on the draft's branch: the fix unit takes the plan's
  // task and stays a fix, so publish asks a record only for what it built and pushes to the same pull request.
  test("a fix unit on a drafted unit's PR opens the run for its task owed again, and stays a fix", () => {
    const { repo, pbPr } = publishedBranch();
    const { plan } = pbJson(pbPr({}, "plan", "new", "Widgets").stdout);
    writeFileSync(join(repo.dir, plan), ["## Tasks", "", "### Tracer 1: Widgets", "", "#### PR: Widget", "", `PR: ${FAKE_PR_URL}`, "", "- [x] **Task W1**", "", "- [ ] **Task W2**", ""].join("\n"));
    assert.equal(pbPr({}, "unit", "fix").code, 0);

    const opened = pbPr({}, "run", "open", "--kind", "code", "--plan", plan);

    assert.equal(opened.code, 0, opened.stderr);
    const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
    assert.deepEqual([unit.unit ?? null, unit.plan ?? null, unit.fixOf], [null, null, FAKE_PR_URL]);
    assert.deepEqual(JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), "utf8")).plan, { path: plan, title: "Task W2" });
  });

  // A task not ticked in a unit already published is work left (Progress rules 0 and 5): the plan's picker names it, and
  // pb unit switch (or pb unit open --plan, which the picker's next leads to) takes the unit up on its own branch as a fix on
  // its pull request, so the new commits go to the same pull request.
  for (const [label, takeUp] of [["pb unit switch", (pbPr) => pbPr({}, "unit", "switch", "Orders")], ["pb unit open --plan", (pbPr, plan) => pbPr({}, "unit", "open", "--type", "feat", "--slug", "orders", "--plan", plan)]]) {
    test(`a published unit's task left to do is named by plan next, and ${label} takes the unit up as a fix on its pull request`, () => {
      const { repo, pbPr } = publishedBranch();
      git(repo, "switch", "-q", "main");
      const { plan } = pbJson(pbPr({}, "plan", "new", "Orders").stdout);
      writeFileSync(join(repo.dir, plan), ["## Tasks", "", "### Tracer 1: Orders", "", "#### PR: Orders", "", `PR: ${FAKE_PR_URL} branch: feat/x`, "", "- [x] **Task 64**", "", "- [ ] **Task 65**", "", "#### PR: Widget", "", "- [ ] **Task 70**", ""].join("\n"));

      assert.equal(pbJson(pbPr({}, "plan", "next", plan).stdout).next?.title, "Task 65");
      const taken = takeUp(pbPr, plan);

      assert.equal(taken.code, 0, taken.stderr);
      assert.equal(git(repo, "branch", "--show-current"), "feat/x");
      const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
      assert.deepEqual([unit.unit, unit.fixOf, unit.plan ?? null], ["Orders", FAKE_PR_URL, null]);
      const opened = pbPr({}, "run", "open", "--kind", "code", "--plan", plan);
      assert.equal(opened.code, 0, opened.stderr);
      assert.deepEqual(JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), "utf8")).plan, { path: plan, title: "Task 65" });
    });
  }

  // A published unit's pull request merged with a task left: pb unit fix could not take it, so pb plan next hands the task to
  // one follow-up unit, names it there, and never names the merged unit again (Progress rules 0 and 3).
  test("a merged unit's task left goes to one follow-up unit, which plan next names, never the merged unit", () => {
    const { repo, pbPr } = publishedBranch();
    git(repo, "switch", "-q", "main");
    const { plan } = pbJson(pbPr({}, "plan", "new", "Orders").stdout);
    writeFileSync(join(repo.dir, plan), ["## Tasks", "", "### Tracer 1: Orders", "", "#### PR: Orders", "", `PR: ${FAKE_PR_URL} branch: feat/x`, "", "- [x] **Task 64**", "", "- [ ] **Task 65**", "", "#### PR: Widget", "", "- [ ] **Task 70**", ""].join("\n"));

    const first = pbJson(pbPr({ state: "MERGED" }, "plan", "next", plan).stdout).next;
    const again = pbJson(pbPr({ state: "MERGED" }, "plan", "next", plan).stdout).next;

    assert.deepEqual([first.unit, first.title], ["Orders follow-up", "Task 65"]);
    assert.deepEqual(again, first);
    assert.equal(readFileSync(join(repo.dir, plan), "utf8").match(/Task 65/g).length, 1, "the task moved, no copy left behind");
    assert.equal(pbPr({}, "unit", "switch", "Orders").code, 1, "the merged unit is no work to take up");
  });

  // The published take-up checks a branch out as the parked switch does, so it refuses a dirty tree the same way: git would
  // carry the files to the pull request's branch.
  test("a dirty tree refuses the published take-up as it refuses a parked switch", () => {
    const { repo, pbPr } = publishedBranch();
    git(repo, "switch", "-q", "main");
    const { plan } = pbJson(pbPr({}, "plan", "new", "Orders").stdout);
    writeFileSync(join(repo.dir, plan), ["## Tasks", "", "### Tracer 1: Orders", "", "#### PR: Orders", "", `PR: ${FAKE_PR_URL} branch: feat/x`, "", "- [x] **Task 64**", "", "- [ ] **Task 65**", ""].join("\n"));
    writeFileSync(join(repo.dir, "widget.txt"), "half done\n");

    const taken = pbPr({}, "unit", "switch", "Orders");

    assert.equal(taken.code, 1, taken.stdout);
    assert.match(taken.stderr, /uncommitted changes.*widget\.txt/);
    assert.equal(git(repo, "branch", "--show-current"), "main");
  });

  // A stacked PR whose parent branch moved (the PR below it changed): the branch is pushed, so pb takes the parent's new tip
  // in by a merge, never a rebase (auto-route.mjs takeInWay): the PR's own commits keep their shas and nothing is force-pushed.
  test("a fix unit whose PR base moved takes it in by a merge, keeping the PR head where it was", () => {
    const { repo, head, pbPr } = publishedBranch();
    const opened = pbPr({}, "unit", "fix");
    assert.equal(opened.code, 0, opened.stderr);
    git(repo, "switch", "-q", "main");
    const moved = commit(repo, "parent.txt");
    git(repo, "push", "-q", "origin", "main");
    git(repo, "switch", "-q", "feat/x");

    const status = pbPr({}, "unit", "status");

    assert.equal(status.code, 0, status.stderr);
    assert.equal(pbJson(status.stdout).status, "reconciled");
    const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
    assert.equal(git(repo, "merge-base", "--is-ancestor", head, "HEAD"), "", "the PR's commit kept its sha");
    assert.equal(git(repo, "merge-base", "HEAD", "origin/main"), moved, "the branch holds the parent's new tip");
    assert.deepEqual([unit.fixBase, unit.baseSha, rewrittenBranch(repo.dir, unit)], [moved, head, null], "nothing was rewritten, so there is nothing to force-push");
  });

  // A branch the human rebased by hand has no task commits, so the only thing to publish is the rewrite: pb pushes it to the
  // same PR, leased on the PR head it was rebased from, once a human approved G:publish.
  test("a pure rebase publishes to the same PR with a lease, after a human's approval", () => {
    const { repo, head, pbPr } = publishedBranch();
    assert.equal(pbPr({}, "unit", "fix").code, 0);
    git(repo, "switch", "-q", "main");
    commit(repo, "parent.txt");
    git(repo, "push", "-q", "origin", "main");
    git(repo, "switch", "-q", "feat/x");
    git(repo, "rebase", "-q", "--onto", "origin/main", fixBaseOf(repo), "feat/x");
    assert.equal(pbPr({}, "unit", "status").code, 0);
    const rebasedHead = git(repo, "rev-parse", "HEAD");
    const taskDir = join(repo.dir, ".pairingbuddy", "run", "task");
    mkdirSync(taskDir, { recursive: true });
    writeLedger(join(taskDir, "ledger.json"), { ...baseLedger(), kind: "publish", taskType: "publish", stage: { name: "pr-draft", status: "done", runId: "r1", attempt: 1 }, stages: [{ name: "pr-draft", status: "done" }], gates: { "G:publish": { source: "human", answer: "approve", ...publishFacts(repo.dir) } } });

    const published = pbPr({ headRefOid: head }, "publish");

    assert.equal(published.code, 0, published.stderr);
    assert.equal(pbJson(published.stdout).result, "published");
    assert.equal(git(repo, "rev-parse", "origin/feat/x"), rebasedHead, "the remote branch is the rebased one");
    assert.notEqual(rebasedHead, head);
  });

  test("under auto, G:publish on a pure rebase asks the human, naming both heads", () => {
    const { repo, head, pbPr } = publishedBranch();
    assert.equal(pbPr({}, "unit", "fix").code, 0);
    git(repo, "switch", "-q", "main");
    commit(repo, "parent.txt");
    git(repo, "push", "-q", "origin", "main");
    git(repo, "switch", "-q", "feat/x");
    git(repo, "rebase", "-q", "--onto", "origin/main", fixBaseOf(repo), "feat/x");
    assert.equal(pbPr({}, "unit", "status").code, 0);
    const rebasedHead = git(repo, "rev-parse", "HEAD");
    const taskDir = join(repo.dir, ".pairingbuddy", "run", "task");
    mkdirSync(taskDir, { recursive: true });
    writeLedger(join(taskDir, "ledger.json"), { ...baseLedger(), kind: "publish", taskType: "publish", policy: { mode: "auto", source: "permission_mode" }, stage: { name: "pr-draft", status: "done", runId: "r1", attempt: 1 }, stages: [{ name: "pr-draft", status: "done" }] });

    const asked = pbPr({ headRefOid: head }, "gate", "eval");

    assert.equal(asked.code, 0, asked.stderr);
    const result = pbJson(asked.stdout);
    assert.equal(result.result, "needs-human-command");
    assert.equal(result.gate, "G:publish");
    for (const sha of [head, rebasedHead]) assert.ok(result.reason.includes(sha.slice(0, 7)), `names ${sha.slice(0, 7)}: ${result.reason}`);
    assert.match(result.humanCommand, /"Approve" in \/pb-questions/);
    const approvedNow = pbPr({}, "human", "approve", "G:publish");
    assert.equal(approvedNow.code, 0, approvedNow.stderr);
    const published = pbPr({ headRefOid: head }, "publish");
    assert.equal(published.code, 0, published.stderr);
    assert.equal(git(repo, "rev-parse", "origin/feat/x"), rebasedHead, "the human's approval sent the rebased branch");
  });
});

