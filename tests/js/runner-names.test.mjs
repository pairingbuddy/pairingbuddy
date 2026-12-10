// A test runner whose output never names a test, failing or not, leaves pb unable to tell a RED that fails on its
// assertion from one that fails for another reason. pb checks it once per test-config and runner (at the baseline, the
// config's first use, or at the first RED it cannot judge), keeps the answer, proposes a reporter that names failing tests
// when it knows the runner (pb config propose), and stops such a RED at once as a config problem, spending no try. Against
// the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { CLI, ROOT, STAGE_SCRIPT, agents, git, gitEnv, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { namingRunArgs, runNamesTests } from "../../shared-node/runner-names.mjs";
import { startNamed } from "./built-then-broken.mjs";

after(removeTempDirs);

const OUTCOMES = { byContent: { t0: ["the change"], t1: ["the change"] } };
const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const pb = (repo, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv() });
const pbJson = (repo, ...args) => JSON.parse(execFileSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv() }));

// The fake runner under a name: "pytest" makes it a runner pb knows a reporter for.
function asRunner(repo, name) {
  if (name !== "fake.mjs") copyFileSync(join(repo.dir, "fake.mjs"), join(repo.dir, name));
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "the runner");
  const path = join(repo.dir, ".pairingbuddy", "test-config.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  config.runners.fake.command = `node ${name}`;
  const text = JSON.stringify(config);
  writeFileSync(path, text);
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, configHash: createHash("sha256").update(text).digest("hex") }));
}

function quietRepo(name) {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.outcomes({ ...OUTCOMES, quiet: true });
  asRunner(repo, name);
  return repo;
}

function build(repo) {
  const tries = {};
  const act = (role, key) => {
    const id = key.split(".")[2];
    tries[`${role} ${id}`] = (tries[`${role} ${id}`] ?? 0) + 1;
    if (role === "create-test-placeholders") {
      if (!git(repo.dir, "show", "HEAD:tests/a.mjs").includes("t0")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };
  return { act, tries };
}

const run = (repo, stand, attempt = 1) => runScript(STAGE_SCRIPT, { args: { attempt, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, stand.act) });

test("a RED under a runner that names no test stops at once as a config problem, spending no try", async () => {
  const repo = quietRepo("fake.mjs");
  const stand = build(repo);
  const { result } = await run(repo, stand);
  const { stop } = repo.ledger();
  assert.equal(stop?.code, "runner-names-no-test", JSON.stringify(stop));
  assert.notEqual(result.stopReason, "step-failed");
  assert.equal(stand.tries["implement-tests t0"], 1, "no retry: the step is not at fault");
  assert.match(stop.detail, /not the step's work/);
  assert.match(stop.options.join(" "), /reporter/);
});

test("for a runner pb knows, the stop proposes a reporter that names failing tests, and once applied the build goes on and finishes", async () => {
  const repo = quietRepo("pytest");
  const first = await run(repo, build(repo));
  const { stop } = repo.ledger();
  assert.equal(stop?.code, "runner-names-no-test", JSON.stringify(first.result).slice(0, 300));
  const proposals = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "config-proposals.json"), "utf8"));
  const proposal = (Array.isArray(proposals) ? proposals : proposals.proposals).at(-1);
  assert.equal(proposal.key, "runners.fake.run_args");
  assert.deepEqual(proposal.new, ["-rfE"]);
  assert.match(stop.options.join(" "), /config apply/);

  const applied = pb(repo, "human", "config", "apply", String(proposal.n));
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(pb(repo, "stage", "fail").status, 0);
  // The next attempt starts through the real gate, from the last commit, once the stages before the build stand.
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages], gates: { ...ledger.gates, "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } }));
  const { attempt } = startNamed(repo);

  const again = await run(repo, build(repo), attempt);
  assert.equal(again.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(repo.ledger().stages.at(-1).status, "done");
});

test("the baseline checks each runner once: one whose failing run names no test is kept as such, with a reporter proposed", () => {
  const repo = quietRepo("pytest");
  repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
  const baseline = pbJson(repo, "test", "--baseline");
  assert.deepEqual(baseline.runnersNameNoTest?.map(({ runner }) => runner), ["fake"], JSON.stringify(baseline).slice(0, 400));
  assert.deepEqual(baseline.runnersNameNoTest[0].proposal.new, ["-rfE"]);
  const kept = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "runner-names.json"), "utf8"));
  assert.equal(Object.values(kept)[0].names, false);
});

test("a runner that names its tests is kept as naming them, and a RED whose file does not load is still the step's", async () => {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.outcomes(OUTCOMES);
  const stand = build(repo);
  const act = (role, key, prompt) => {
    if (role === "implement-tests" && key.split(".")[2] === "t0" && (stand.tries["implement-tests t0"] ?? 0) === 0) {
      stand.tries["implement-tests t0"] = 1;
      repo.write("tests/a.mjs", "real t0 BROKEN\nplaceholder t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    }
    return stand.act(role, key, prompt);
  };
  const { result } = await run(repo, { act });
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-tests t0"], 2, "the broken file was refused as the step's");
  const kept = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "runner-names.json"), "utf8"));
  assert.equal(Object.values(kept)[0].names, true);
});

test("the reporter pb proposes per runner it knows, and none twice", () => {
  assert.deepEqual(namingRunArgs(["pytest", "tests"], []), ["-rfE"]);
  assert.equal(namingRunArgs(["pytest"], ["-ra"]), null, "a pytest -r that shows failures already names them");
  assert.deepEqual(namingRunArgs(["node", "--test"], []), ["--test-reporter=spec"]);
  assert.deepEqual(namingRunArgs(["npx", "jest"], ["--ci"]), ["--ci", "--verbose"]);
  assert.deepEqual(namingRunArgs(["npx", "vitest", "run"], []), ["--reporter=verbose"]);
  assert.equal(namingRunArgs(["./run-tests.sh"], []), null, "an unknown runner gets no guess");
});

test("what a run says of its runner's naming", () => {
  assert.equal(runNamesTests({ exitCode: 1, failures: ["FAILED a::b"] }), true);
  assert.equal(runNamesTests({ exitCode: 1, failures: [] }), false);
  assert.equal(runNamesTests({ exitCode: 0 }), null, "a pass says nothing");
  assert.equal(runNamesTests({ exitCode: null, cannotRun: "ENOENT" }), null);
  assert.equal(runNamesTests({ exitCode: null, timedOut: true }), null);
});
