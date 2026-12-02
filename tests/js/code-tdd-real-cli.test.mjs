import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";

// The built code-tdd stage driving the real pb CLI in a scratch repo: the agents are stand-ins that write files and
// their returns, and the runner runs each pb command for real. The control-flow tests stub the CLI's words; this one
// checks the stage and the CLI agree on them, for the path a live run took on 2026-12-01.
const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const STAGE_SCRIPT = join(ROOT, "workflows", "code-tdd.js");
const PB = `node ${ROOT}/cli/pb.mjs`;
const RUNS = join(".git", "test-runs.log");
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const SCENARIOS_KEY = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const noHome = realpathSync(mkdtempSync(join(tmpdir(), "pb-e2e-home-")));
tempDirs.push(noHome);
const gitEnv = () => ({ ...process.env, ...ISOLATED_GIT, HOME: noHome, XDG_CONFIG_HOME: noHome });
const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();

// The fake runner exits with the outcome set for the selected test, so a stand-in agent "fixes" a test by setting it.
const FAKE_TESTS = `
import { appendFileSync, readFileSync } from "node:fs";
const [selected] = process.argv.slice(2);
appendFileSync(${JSON.stringify(RUNS)}, JSON.stringify(selected) + "\\n");
const outcomes = JSON.parse(readFileSync(".git/outcomes.json", "utf8"));
console.log("ran " + selected);
if (selected === undefined) process.exit(Object.values(outcomes).some((code) => code !== 0) ? 1 : 0);
const inFile = Object.entries(outcomes).filter(([name]) => name.startsWith(selected + "::")).map(([, code]) => code);
if (inFile.length > 0) process.exit(inFile.some((code) => code !== 0) ? 1 : 0);
process.exit(Object.hasOwn(outcomes, selected) ? outcomes[selected] : 5);
`;

const row = (id) => ({ test_id: id, test_case_id: id, scenario_id: "s1", runner_id: "fake", test_file: "tests/a.mjs", test_function: id });

function makeRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-e2e-")));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "feature");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "tests", "a.mjs"), "seed\n");
  writeFileSync(join(dir, "src.mjs"), "seed\n");
  writeFileSync(join(dir, "fake.mjs"), FAKE_TESTS);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  const runner = { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [], selector_template: ["{test_file}::{test_function}"] };
  const configText = JSON.stringify({ source_directory: ".", runners: { fake: runner }, default_runner: "fake" });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: null, lastSeen: null }, task: "Task 1", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [{ name: "code-scenarios", status: "done", attempt: 1 }], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
  });
  const repo = {
    dir,
    ledger: () => readLedger(ledgerPath),
    write: (name, text) => writeFileSync(join(dir, name), text),
    outcomes: (next) => writeFileSync(join(dir, ".git", "outcomes.json"), JSON.stringify(next)),
    artifact: (key, content) => writeFileSync(join(taskDir, "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", ...content })),
  };
  repo.outcomes({ "tests/a.mjs::t0": 1, "tests/a.mjs::t1": 1 });
  repo.artifact(SCENARIOS_KEY, { scenarios: [{ scenario_id: "s1", description: "the change", test_cases: [{ test_case_id: "t0", description: "first" }, { test_case_id: "t1", description: "second" }] }], family: [], family_none_reason: "no other place shares the mechanism" });
  return repo;
}

// The runner runs every pb command of its prompt for real, in order, and stops at the first that fails.
function runPb(repo, prompt) {
  let last = { cli_exit_code: 0, cli_output: "" };
  for (const line of blockOf(prompt, "commands").split("\n")) {
    const args = line.replace(`${PB} `, "").split(" ");
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", timeout: 30_000, env: gitEnv() });
    last = { cli_exit_code: status, cli_output: status === 0 ? stdout : stderr };
    if (status !== 0) break;
  }
  return last;
}

const BLOCKER = "the test cannot pass without a change to its own test file, tests/a.mjs: drop the retired option there";

// Each stand-in agent does its step to the repo and writes its return, as the real agent and its hook do.
function agents(repo, act) {
  return async (prompt, opts) => {
    const pbKey = opts.schema.properties.pb_key.enum[0];
    if (opts.agentType === "pairingbuddy:runner") return { pb_key: pbKey, ...runPb(repo, prompt) };
    const content = act(opts.agentType.replace("pairingbuddy:", ""), pbKey);
    repo.artifact(pbKey, content);
    return { pb_key: pbKey, ambiguity: "", ...content };
  };
}

// The live path: t0 goes through RED and GREEN; t1's GREEN is blocked by t1's own test file twice, pb sends it back
// to RED, and the rewritten test passes at once on t0's code. pb keeps t1 as covered, and the stage finishes.
test("a GREEN blocked by its own test file goes back to RED, the rewrite passes on earlier code, and the stage finishes", async () => {
  const repo = makeRepo();
  const greens = { t0: 0, t1: 0 };
  const act = (role, key) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests" && id === "t0") {
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-tests" && key.includes(".r1.")) {
      repo.write("tests/a.mjs", "real t0\nreal t1 with the retired option\n");
      return { commit_subject: "cover t1", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", "real t0\nreal t1\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 0 });
      return { commit_subject: "drop the retired option from t1", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code" && id === "t0") {
      greens.t0 += 1;
      repo.write("src.mjs", "the change\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 1 });
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    }
    if (role === "implement-code") {
      greens.t1 += 1;
      return { ambiguity: BLOCKER, commit_subject: "make t1 pass", files_changed: [] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };

  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  assert.deepEqual(result.covered, ["t1"]);
  assert.deepEqual(greens, { t0: 1, t1: 2 }, "t1's GREEN ran twice before the send-back, and never after the covered RED");
  const ledger = repo.ledger();
  assert.equal(ledger.stop, null);
  assert.equal(ledger.stage.status, "done");
  assert.equal(ledger.tests.perTest.t1.covered?.done, true);
});

// The live path of 2026-12-02: t1's GREEN tries write code and edit t1's own file, so pb sends t1 back to RED. RED lists
// every file it finds changed, as its prompt asks. With GREEN's code left in the tree, RED would list it and be refused
// as outside the test directory; pb puts the tries away instead, so the rewrite is RED at once and GREEN writes the code.
test("a send-back RED starts from a clean tree: GREEN's leftovers are put away, RED is accepted at once, and GREEN does the code", async () => {
  const repo = makeRepo();
  const reds = { t1: 0 };
  const greens = { t1: 0 };
  const dirty = () => git(repo.dir, "status", "--porcelain", "--", ".", ":!.pairingbuddy").split("\n").filter(Boolean).map((line) => line.slice(3));
  const t1Passes = () => (readFileSync(join(repo.dir, "src.mjs"), "utf8").includes("t1 code") && !readFileSync(join(repo.dir, "tests", "a.mjs"), "utf8").includes("retired") ? 0 : 1);
  const act = (role, key) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests" && id === "t0") {
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code" && id === "t0") {
      repo.write("src.mjs", "the change\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 1 });
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    }
    if (role === "implement-tests") {
      reds.t1 += 1;
      repo.write("tests/a.mjs", reds.t1 === 1 ? "real t0\nreal t1 with the retired option\n" : "real t0\nreal t1\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": t1Passes() });
      return { commit_subject: `cover t1 (${reds.t1})`, files_changed: [...new Set(["tests/a.mjs", ...dirty()])] };
    }
    if (role === "implement-code") {
      greens.t1 += 1;
      repo.write("src.mjs", "the change\nt1 code\n");
      if (greens.t1 <= 2) repo.write("tests/a.mjs", "real t0\nreal t1\n");
      repo.outcomes({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": t1Passes() });
      return { ambiguity: greens.t1 === 2 ? BLOCKER : "", commit_subject: "make t1 pass", files_changed: greens.t1 <= 2 ? ["src.mjs", "tests/a.mjs"] : ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    throw new Error(`unexpected agent ${role}`);
  };

  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.equal(result.stopReason, null, `no stop: ${JSON.stringify(repo.ledger().stop)}`);
  assert.deepEqual(reds, { t1: 2 }, "t1's first RED and one rewrite, accepted at once");
  assert.deepEqual(greens, { t1: 3 }, "two GREEN tries before the send-back, one after it");
  const ledger = repo.ledger();
  assert.equal(ledger.stage.status, "done");
  assert.equal(ledger.tests.perTest.t1.green?.done, true, "t1 closed by its own GREEN, not covered by leftovers");
  assert.match(ledger.tests.perTest.t1.sentBackToRed?.undone?.ref ?? "", /^refs\/pairingbuddy\/feature\/rollback\/code-tdd\/\d+$/);
});
