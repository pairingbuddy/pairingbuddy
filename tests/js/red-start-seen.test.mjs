// Live safety net, 2026-12-04 (Task 115d2, attempt 5): the suite failed at the stage's start, but the snapshot the runner
// relayed had lost its suiteRed field, so the stage reviewed, wrote docs, and pb refused the docs commit for the red suite.
// The workflow then returned with the stage still active, the docs edits left in the tree, and every restart took the same
// path. Against the built safety net and the real pb CLI: a red start is seen whatever the runner makes of pb's words (the
// stage reads pb's own record), a refused docs commit stops the stage, and a restart puts away what an older pb left.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "./pb-in-process.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { CLI, agents, git, gitEnv, removeTempDirs } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { GOOD, SAFETY_NET_SCRIPT, builtThenBroken, pb, stageArgs, startNamed } from "./built-then-broken.mjs";

after(removeTempDirs);

const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const NO_MEND = () => {
  throw new Error("no mend expected");
};
const pbAsync = (repo, args, env = {}) => new Promise((resolve) => {
  execFile(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: { ...gitEnv(), ...env } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
});

// The runner's slips, against the real CLI: what it says pb printed, before the runner-return hook puts pb's record there.
// The live slip: the snapshot's document cut after its path list and closed off.
const cutAfterPaths = (output) => output.replace(/"suiteRun":(true|false),"suiteRed":(true|false),/g, "");
// A worse slip than the live one: every word of the suite and its verdict gone.
const nothingAboutTheSuite = () => "Ran the commands. The suite passed and the snapshot listed the paths.";

test("real CLI: a snapshot right after the suite ran as a detached job sees the red suite", async () => {
  const { repo } = await builtThenBroken(NO_MEND);
  startNamed(repo);

  const suite = await pbAsync(repo, ["test", "--full"]);
  assert.equal(suite.code, 0, suite.stderr);
  assert.equal(JSON.parse(suite.stdout).passed, false, "the suite ran red, as a job");
  const snapshot = JSON.parse((await pbAsync(repo, ["snapshot"])).stdout);
  assert.equal(snapshot.suiteRun, true, "the job's run is on record before its caller returns");
  assert.equal(snapshot.suiteRed, true);
});

test("real CLI: a snapshot taken while the suite's job is still running never reads as green", async () => {
  const { repo } = await builtThenBroken(NO_MEND);
  startNamed(repo);

  const early = await pbAsync(repo, ["test", "--full"], { PB_JOB_WAIT_MS: "0" });
  const snapshot = JSON.parse((await pbAsync(repo, ["snapshot"])).stdout);
  assert.ok(early.code === 75 || early.code === 0, `${early.code} ${early.stderr}`);
  assert.ok(snapshot.suiteRun === false || snapshot.suiteRed === true, `a suite not yet on record is never green: ${JSON.stringify({ suiteRun: snapshot.suiteRun, suiteRed: snapshot.suiteRed })}`);
  // The same words collect the job's run, and the snapshot then sees it red.
  const collected = await pbAsync(repo, ["test", "--full"]);
  assert.equal(collected.code, 0, collected.stderr);
  assert.equal(JSON.parse((await pbAsync(repo, ["snapshot"])).stdout).suiteRed, true);
});

for (const [slip, runnerSays] of [["cuts the snapshot short, as live", cutAfterPaths], ["says nothing of the suite at all", nothingAboutTheSuite]]) {
  test(`real CLI: a runner that ${slip} cannot hide the red start: the run goes back to the build with no review or docs`, async () => {
    const { repo, act } = await builtThenBroken(NO_MEND);
    writeFileSync(join(repo.dir, "CHANGELOG.md"), "# Changelog\n");
    git(repo.dir, "add", "CHANGELOG.md");
    git(repo.dir, "commit", "-q", "-m", "a changelog");
    assert.deepEqual(startNamed(repo), { name: "code-safety-net", attempt: 1 });
    const roles = [];
    const agent = agents(repo, (role, key, prompt) => {
      roles.push(role);
      return act(role, key, prompt);
    }, undefined, { runnerSays });

    const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent });

    assert.equal(net.result.sentBack, "code-tdd", JSON.stringify(net.result).slice(0, 400));
    assert.deepEqual(roles, [], "no lens, fix or docs agent ran on a red suite");
    assert.equal(git(repo.dir, "status", "--porcelain", "--", "CHANGELOG.md"), "", "no docs edit was made");
    assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 }, "the build runs next");
  });
}

test("real CLI: a docs commit refused on a suite that was green at the start stops as tests-red, never active", async () => {
  const { repo, act } = await builtThenBroken(NO_MEND);
  // The start is green: the fixture is back. The docs edit is what breaks a test that reads the changelog.
  repo.write("tests/fixture.mjs", GOOD);
  writeFileSync(join(repo.dir, "CHANGELOG.md"), "# Changelog\nkeep me\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "fixture back, and a changelog a test reads");
  const outcomes = JSON.parse(readFileSync(join(repo.dir, ".git", "outcomes.json"), "utf8"));
  repo.outcomes({ ...outcomes, needsFiles: { ...outcomes.needsFiles, "tests/c.mjs::changelog": [["CHANGELOG.md", "keep me"]] } });
  startNamed(repo);
  const docsAct = (role, key, prompt) => {
    if (role !== "update-documentation") return act(role, key, prompt);
    writeFileSync(join(repo.dir, "CHANGELOG.md"), "# Changelog\n- rewritten\n");
    return { ambiguity: "", notes: "", commit_subject: "docs: rewrite", files_changed: ["CHANGELOG.md"] };
  };

  const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, docsAct) });

  assert.equal(net.result.stopReason, "tests-red", JSON.stringify(net.result).slice(0, 300));
  const ledger = repo.ledger();
  assert.equal(ledger.stop?.code, "tests-red", "pb holds the stop, so the stage is never left active with nothing recorded");
  assert.equal(readFileSync(join(repo.dir, "CHANGELOG.md"), "utf8"), "# Changelog\nkeep me\n", "the refused docs edit is put away");
});

test("real CLI: the next attempt starts with the edits a refused docs step left put away", async () => {
  const { repo } = await builtThenBroken(NO_MEND);
  writeFileSync(join(repo.dir, "CHANGELOG.md"), "# Changelog\n");
  git(repo.dir, "add", "CHANGELOG.md");
  git(repo.dir, "commit", "-q", "-m", "a changelog");
  startNamed(repo);
  pb(repo, "snapshot");
  // What the live worktree held: the docs return, its edit in the tree, and pb's record of the refusal.
  const key = "code-safety-net.update-documentation.-.r1.a1";
  repo.artifact(key, { notes: "", commit_subject: "docs: x", files_changed: ["CHANGELOG.md"] });
  writeFileSync(join(repo.dir, "CHANGELOG.md"), "# Changelog\n\n- left behind\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "last-refusal.json"), JSON.stringify({ stage: "code-safety-net", attempt: 1, step: "docs", item: null, key, count: 1, text: "the tests failed, so nothing was committed.", summary: "the tests failed" }));

  pb(repo, "stage", "fail");
  startNamed(repo);

  const kept = repo.ledger().leftovers.at(-1);
  assert.deepEqual(kept.paths, ["CHANGELOG.md"]);
  assert.equal(readFileSync(join(repo.dir, "CHANGELOG.md"), "utf8"), "# Changelog\n");
  assert.match(git(repo.dir, "diff", "HEAD", kept.ref, "--", "CHANGELOG.md"), /\+- left behind/);
});

// An edit made while the stage ran is the run's (tree.at): the stopped stage's leftovers go at pb stage fail itself, so no
// session finds pb's own dirty tree before the rerun starts; nothing is lost, the ref keeps it.
test("real CLI: pb stage fail puts away at once what the stopped stage left, under a rollback ref", async () => {
  const { repo } = await builtThenBroken(NO_MEND);
  startNamed(repo);
  const before = readFileSync(join(repo.dir, "src.mjs"), "utf8");
  writeFileSync(join(repo.dir, "src.mjs"), "the change\n// a fix's half-done edit\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "last-refusal.json"), JSON.stringify({ stage: "code-safety-net", attempt: 1, step: "fix", item: "g1", key: "code-safety-net.fix.g1.r2.a1", count: 1, text: "x", summary: "x" }));

  const failed = pb(repo, "stage", "fail");

  assert.deepEqual(failed.putAway?.paths, ["src.mjs"]);
  assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), before);
  assert.match(git(repo.dir, "diff", "HEAD", failed.putAway.ref, "--", "src.mjs"), /\+\/\/ a fix's half-done edit/);
});

test("real CLI: a red start with all five fixes of the stage already used goes back to the build", async () => {
  const { repo, act } = await builtThenBroken(NO_MEND);
  startNamed(repo);
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, fixes: { ...(ledger.fixes ?? {}), rollbacks: [1, 2, 3, 4, 5].map((n) => ({ key: `code-safety-net.fix.g1.r${n + 1}.a1`, kind: "red", ref: `refs/pairingbuddy/rollback/${n}`, sha: "1".repeat(40), base: "0".repeat(40) })) } }));

  const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, act) });

  assert.equal(net.result.sentBack, "code-tdd", JSON.stringify(net.result).slice(0, 300));
  assert.equal(repo.ledger().stop, null);
  assert.ok(existsSync(ledgerPath(repo)));
});
