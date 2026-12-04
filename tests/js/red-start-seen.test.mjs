// Live safety net, 2026-12-04 (Task 115d2, attempt 5): the suite failed at the stage's start, but the snapshot the runner
// relayed had lost its suiteRed field, so the stage reviewed, wrote docs, and pb refused the docs commit for the red suite.
// The workflow then returned with the stage still active, the docs edits left in the tree, and every restart took the same
// path. Against the built safety net and the real pb CLI: a red start is seen however the relay comes back, a refused
// docs commit sends the run back or stops it, its edits are put away, and a restart puts away what an older pb left.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { CLI, agents, git, gitEnv, removeTempDirs } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { SUM_FIELD } from "../../shared-node/relay-sum.mjs";
import { GOOD, SAFETY_NET_SCRIPT, builtThenBroken, pb, stageArgs, startNamed } from "./built-then-broken.mjs";

after(removeTempDirs);

const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const NO_MEND = () => {
  throw new Error("no mend expected");
};
const pbAsync = (repo, args, env = {}) => new Promise((resolve) => {
  execFile(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: { ...gitEnv(), ...env } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
});

// A stage's runner that relays pb's real output, then changes it as `change(commands, relay, n)` says: the live runner's
// slips, against the real CLI.
function changingRunner(repo, act, change) {
  const real = agents(repo, act);
  const seen = {};
  return async (prompt, opts) => {
    const relay = await real(prompt, opts);
    if (opts.agentType !== "pairingbuddy:runner" || relay === null) return relay;
    const commands = /<commands>\n([\s\S]*?)\n<\/commands>/.exec(prompt)[1].split("\n").map((line) => line.replace(/^node \S+ /, ""));
    const words = commands.join(" && ");
    seen[words] = (seen[words] ?? 0) + 1;
    return change(commands, relay, seen[words]) ?? relay;
  };
}

// The live slip: the snapshot's document cut after its path list and closed off, sum and all.
const cutAfterPaths = (relay) => {
  const doc = JSON.parse(relay.cli_output);
  return { ...relay, cli_output: JSON.stringify({ [SUM_FIELD]: doc[SUM_FIELD], ok: true, paths: doc.paths }) };
};
// A worse slip than the live one: the runner also dropped the sum, so the stage cannot tell; the docs commit pb refuses
// is then what sends the run back.
const strippedOfSumAndSuite = (relay) => {
  const { [SUM_FIELD]: _sum, suiteRed: _red, suiteRun: _run, ...doc } = JSON.parse(relay.cli_output);
  return { ...relay, cli_output: JSON.stringify(doc) };
};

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

test("real CLI: the live shortened snapshot runs again, and the red start goes back to the build with no review or docs", async () => {
  const { repo, act } = await builtThenBroken(NO_MEND);
  assert.deepEqual(startNamed(repo), { name: "code-safety-net", attempt: 1 });
  const roles = [];
  const agent = changingRunner(repo, (role, key, prompt) => {
    roles.push(role);
    return act(role, key, prompt);
  }, (commands, relay, n) => (commands.at(-1) === "snapshot" && n === 1 ? cutAfterPaths(relay) : undefined));

  const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent });

  assert.equal(net.result.sentBack, "code-tdd", JSON.stringify(net.result).slice(0, 400));
  assert.deepEqual(roles, [], "no lens, fix or docs agent ran on a red suite");
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 }, "the build runs next");
});

test("real CLI: a red start the relay hid entirely still ends in a send-back at the refused docs commit, its edits put away", async () => {
  const { repo, act } = await builtThenBroken(NO_MEND);
  writeFileSync(join(repo.dir, "CHANGELOG.md"), "# Changelog\n");
  git(repo.dir, "add", "CHANGELOG.md");
  git(repo.dir, "commit", "-q", "-m", "a changelog");
  startNamed(repo);
  const docsAct = (role, key, prompt) => {
    if (role !== "update-documentation") return act(role, key, prompt);
    writeFileSync(join(repo.dir, "CHANGELOG.md"), "# Changelog\n\n- the change\n");
    return { ambiguity: "", notes: "", commit_subject: "docs: the change", files_changed: ["CHANGELOG.md"] };
  };
  const agent = changingRunner(repo, docsAct, (commands, relay) => (commands.at(-1) === "snapshot" && relay.cli_exit_code === 0 ? strippedOfSumAndSuite(relay) : undefined));

  const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent });

  assert.equal(net.result.sentBack, "code-tdd", JSON.stringify({ stopReason: net.result.stopReason, stop: repo.ledger().stop }));
  assert.equal(repo.ledger().stop, null);
  assert.equal(readFileSync(join(repo.dir, "CHANGELOG.md"), "utf8"), "# Changelog\n", "the refused docs edit is out of the tree");
  assert.equal(git(repo.dir, "status", "--porcelain", "--", "CHANGELOG.md"), "");
  const refs = git(repo.dir, "for-each-ref", "--format=%(refname)", "refs/").split("\n").filter((ref) => ref.includes("/rollback/code-safety-net/"));
  assert.equal(refs.length, 1, `the edit is kept under one rollback ref: ${refs.join(", ")}`);
  assert.match(git(repo.dir, "diff", "HEAD", refs[0], "--", "CHANGELOG.md"), /\+- the change/);
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });
});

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

test("real CLI: pb stage fail puts away the edits a refused docs step left (an older pb's leftovers), so the restart starts clean", async () => {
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

  const failed = pb(repo, "stage", "fail");

  assert.deepEqual(failed.putAway?.paths, ["CHANGELOG.md"], JSON.stringify(failed));
  assert.equal(readFileSync(join(repo.dir, "CHANGELOG.md"), "utf8"), "# Changelog\n");
  assert.match(git(repo.dir, "diff", "HEAD", failed.putAway.ref, "--", "CHANGELOG.md"), /\+- left behind/);
});

test("real CLI: pb stage fail leaves the tree as it is when the attempt's last refusal was not a docs step's", async () => {
  const { repo } = await builtThenBroken(NO_MEND);
  startNamed(repo);
  writeFileSync(join(repo.dir, "src.mjs"), "the change\n// the human's own edit\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "last-refusal.json"), JSON.stringify({ stage: "code-safety-net", attempt: 1, step: "fix", item: "g1", key: "code-safety-net.fix.g1.r2.a1", count: 1, text: "x", summary: "x" }));

  const failed = pb(repo, "stage", "fail");

  assert.equal(failed.putAway, undefined);
  assert.match(readFileSync(join(repo.dir, "src.mjs"), "utf8"), /the human's own edit/);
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
