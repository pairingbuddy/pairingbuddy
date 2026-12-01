import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeLedger } from "../../shared-node/ledger.mjs";
import { bindSession, findSessionRoot, sessionsDirectory } from "../../shared-node/run-root.mjs";
import { resolveRunDirectory } from "../../shared-node/unit-worktree.mjs";
import { env, makeRepo, pb } from "./cli-repo-fixture.mjs";
import { pbFrom, spikePlugin } from "./spike-plugin-fixture.mjs";
import { blockOf, runScript } from "./harness.mjs";
import { violations } from "./schema-check.mjs";

// Tests created from the code scenarios artifact. A test that still calls
// assert.fail(PLACEHOLDER) fails until its implementation exists; the others
// are real. Never use { skip } here: the JS suite treats skipped tests as
// failures.

const PLACEHOLDER = "placeholder: not implemented";
const CONFIG_STAGE = join(fileURLToPath(new URL("../..", import.meta.url)), "workflows", "code-config.js");
const INTAKE_STAGE = join(fileURLToPath(new URL("../..", import.meta.url)), "workflows", "intake.js");
const CLI = join(fileURLToPath(new URL("../..", import.meta.url)), "cli", "pb.mjs");

// A run root whose run/unit.json holds the given record, removed after the test.
const rootWithUnit = (t, record) => {
  const root = mkdtempSync(join(tmpdir(), "pb-unit-worktree-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify(record));
  return root;
};

// A git root with an open task and a unit whose worktree is a separate folder. Both folders hold a runner that records the
// directory it ran in next to itself (ran-in.txt), so whichever tree a test run used holds the record.
const rootWithOpenTaskAndWorktree = (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pb-unit-worktree-root-")));
  const worktree = realpathSync(mkdtempSync(join(tmpdir(), "pb-unit-worktree-tree-")));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(worktree, { recursive: true, force: true });
  });
  execFileSync("git", ["init", "-q"], { cwd: root });
  const config = JSON.stringify({
    source_directory: ".",
    runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } },
    default_runner: "fake",
  });
  mkdirSync(join(root, ".pairingbuddy", "run", "task", "artifacts"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), config);
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "x", branch: "feat/my-slug", worktree }));
  writeLedger(join(root, ".pairingbuddy", "run", "task", "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: null,
    owner: { sessionId: null, lastSeen: null }, task: "Task 115c", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(config).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
  });
  const runner = 'import { appendFileSync } from "node:fs";\nappendFileSync("ran-in.txt", process.cwd() + "\\n");\n';
  writeFileSync(join(root, "fake.mjs"), runner);
  writeFileSync(join(worktree, "fake.mjs"), runner);
  return { root, worktree };
};

const gitIn = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: env() }).trim();
const SPIKE_KEY = "code-spike-unit.explore-spike-unit.u1.r1.a1";
const SPIKE = { goal: "Learn X", code_location: "spike", exploration_mode: "questions", doc_path: "docs/spikes/learn-x.md", units: [{ id: "u1", name: "Probe", description: "Does the probe work?", execution: { language: "python", run_command: "python try.py", working_directory: "spike/u1" } }] };
const SPIKE_LEDGER = { taskType: "spike", stage: { name: "code-spike-unit", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: [{ name: "code-spike-unit", status: "active" }], checkpoints: [] };

// Scenario: resolve-unit-worktree

test("resolve-returns-open-unit-worktree", (t) => {
  const worktree = join(tmpdir(), "pb-worktrees", "feat", "my-slug");
  const root = rootWithUnit(t, { unit: "x", branch: "feat/my-slug", worktree });

  const directory = resolveRunDirectory(root);

  assert.equal(directory, worktree, "the resolver returns the worktree path the open unit records, not the run root");
});

test("resolve-legacy-unit-uses-root", (t) => {
  const root = rootWithUnit(t, { unit: "x", branch: "feat/my-slug" });

  const directory = resolveRunDirectory(root);

  assert.equal(directory, root, "a unit opened the old way records no worktree, so the resolver returns the run root");
});

test("resolve-no-unit-uses-root", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pb-unit-worktree-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const directory = resolveRunDirectory(root);

  assert.equal(directory, root, "with no open unit the resolver returns the run root");
});

test("resolve-unreadable-unit-uses-root", (t) => {
  const root = rootWithUnit(t, {});
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), "{ not json");

  const directory = resolveRunDirectory(root);

  assert.equal(directory, root, "with an unreadable unit record the resolver returns the run root");
});

test("resolve-from-worktree-cwd", (t) => {
  const worktree = mkdtempSync(join(tmpdir(), "pb-unit-worktree-top-"));
  t.after(() => rmSync(worktree, { recursive: true, force: true }));
  writeFileSync(join(worktree, ".git"), "gitdir: /repo/.git/worktrees/my-slug\n");
  const cwd = join(worktree, "src", "deep");
  mkdirSync(cwd, { recursive: true });
  const root = rootWithUnit(t, { unit: "x", branch: "feat/my-slug", worktree });
  const sessionId = `pb-test-${process.pid}-${Date.now()}`;
  t.after(() => rmSync(join(sessionsDirectory(), sessionId), { force: true }));
  bindSession(sessionId, root);

  const foundRoot = findSessionRoot(cwd, sessionId);
  const directory = resolveRunDirectory(foundRoot);

  assert.equal(foundRoot, root, "a verb run from inside the worktree finds the run root its session is bound to, not null");
  assert.equal(directory, worktree, "from that root the resolver gives the same worktree the cwd is in");
});

// Scenario: pb-commands-in-worktree

test("test-run-cwd-is-worktree", (t) => {
  const { root, worktree } = rootWithOpenTaskAndWorktree(t);

  const done = spawnSync(process.execPath, [CLI, "test", "--full"], { cwd: root, encoding: "utf8", timeout: 30_000 });

  assert.equal(done.status, 0, `pb test --full records the run, stderr: ${done.stderr}`);
  assert.equal(existsSync(join(worktree, "ran-in.txt")), true, "the test command ran with the worktree as its cwd");
  assert.equal(existsSync(join(root, "ran-in.txt")), false, "the test command did not run in the run root");
});

// Records the open unit, the spike and its artifact under root's .pairingbuddy/, and leaves an uncommitted spike/u1/try.py in codeDir.
const writeSpikeUnit = (root, codeDir, unitRecord) => {
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify(unitRecord));
  writeFileSync(join(root, ".pairingbuddy", "run", "task", "spike.json"), JSON.stringify(SPIKE));
  mkdirSync(join(codeDir, "spike", "u1"), { recursive: true });
  writeFileSync(join(codeDir, "spike", "u1", "try.py"), "print(1)\n");
  const artifact = { pb_key: SPIKE_KEY, ambiguity: "", unit_id: "u1", summary: "it works", code_references: [], recommendation: "use it", commit_subject: "try the probe", files_changed: ["spike/u1/try.py"] };
  writeFileSync(join(root, ".pairingbuddy", "run", "task", "artifacts", `${SPIKE_KEY}.json`), JSON.stringify(artifact));
};

// A spike repo with an open unit whose worktree is a separate git worktree holding an uncommitted spike/u1/try.py, and the
// spike-unit artifact that names it, ready for pb checkpoint.
const repoWithSpikeUnitInWorktree = (t, repoOptions = {}) => {
  const repo = makeRepo({ ledger: SPIKE_LEDGER, ...repoOptions });
  const root = repo.dir;
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "pb-unit-worktree-commit-")));
  const worktree = join(parent, "tree");
  t.after(() => {
    try {
      execFileSync("git", ["worktree", "remove", "--force", worktree], { cwd: root, env: env(), stdio: "ignore" });
    } catch {
      // The worktree was never created: nothing to remove, and the test's own failure stays visible.
    }
    rmSync(parent, { recursive: true, force: true });
  });
  gitIn(root, "worktree", "add", "-q", "-b", "feat/my-slug", worktree);
  writeSpikeUnit(root, worktree, { unit: "x", branch: "feat/my-slug", worktree });
  return { repo, root, worktree };
};

test("commit-runs-in-worktree", (t) => {
  const plugin = spikePlugin(t);
  const { repo, root, worktree } = repoWithSpikeUnitInWorktree(t);
  const rootHead = gitIn(root, "rev-parse", "HEAD");

  const result = pbFrom(plugin, repo, "checkpoint", "--step", "spike-unit", "--from", SPIKE_KEY);

  assert.equal(result.code, 0, `the checkpoint commits, stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.equal(gitIn(worktree, "log", "-1", "--format=%s"), "chore: try the probe", "the commit landed on the unit's branch in the worktree");
  assert.equal(gitIn(worktree, "show", "--name-only", "--format=", "HEAD"), "spike/u1/try.py", "the commit holds the spike file the unit wrote");
  assert.equal(gitIn(root, "rev-parse", "HEAD"), rootHead, "the root checkout's HEAD did not move");
});

// A repo whose unit was opened by pb, with in-tree.txt committed in the unit's worktree only, ready for pb snapshot.
const repoWithCommitInOpenedWorktree = () => {
  const repo = makeRepo({ openTask: false, remote: true, staysAtRoot: true });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);
  const { worktree } = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  writeFileSync(join(worktree, "in-tree.txt"), "in the tree\n");
  gitIn(worktree, "add", "in-tree.txt");
  gitIn(worktree, "commit", "-q", "-m", "change in the tree");
  return repo;
};

test("snapshot-in-worktree", () => {
  const repo = repoWithCommitInOpenedWorktree();
  const root = repo.dir;

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds from the root, stderr: ${result.stderr}`);
  const runDir = join(root, ".pairingbuddy", "run");
  assert.deepEqual(JSON.parse(readFileSync(join(runDir, "changed.json"), "utf8")), [{ path: "in-tree.txt", status: "A" }], "changed.json lists what the unit committed in the worktree, though the root checkout has no change");
  assert.match(readFileSync(join(runDir, "subject.diff"), "utf8"), /diff --git a\/in-tree\.txt b\/in-tree\.txt/, "subject.diff holds the worktree's commit");
});

test("checkpoint-in-worktree", (t) => {
  const plugin = spikePlugin(t);
  const { repo, root, worktree } = repoWithSpikeUnitInWorktree(t);
  const worktreeHeadBefore = gitIn(worktree, "rev-parse", "HEAD");

  const result = pbFrom(plugin, repo, "checkpoint", "--step", "spike-unit", "--from", SPIKE_KEY);

  assert.equal(result.code, 0, `the checkpoint succeeds from the root, stdout ${result.stdout}, stderr ${result.stderr}`);
  const worktreeHead = gitIn(worktree, "rev-parse", "HEAD");
  assert.notEqual(worktreeHead, worktreeHeadBefore, "the checkpoint moved the worktree's HEAD");
  assert.equal(gitIn(worktree, "rev-parse", "HEAD~1"), worktreeHeadBefore, "the checkpoint commit is built on the worktree's own HEAD");
  const ledger = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
  const record = ledger.checkpoints.find(({ key }) => key === SPIKE_KEY);
  assert.equal(record?.committed, true, "the ledger under the root records the checkpoint as committed");
  assert.equal(record?.sha, worktreeHead, "the recorded sha is the worktree's commit, read from the worktree's git state");
  assert.ok(ledger.commits.includes(worktreeHead), "the ledger lists the worktree's commit");
});

test("legacy-unit-test-runs-in-root", (t) => {
  const { root, worktree } = rootWithOpenTaskAndWorktree(t);
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "x", branch: "feat/my-slug" }));

  const done = spawnSync(process.execPath, [CLI, "test", "--full"], { cwd: root, encoding: "utf8", timeout: 30_000 });

  assert.equal(done.status, 0, `pb test --full records the run, stderr: ${done.stderr}`);
  assert.equal(existsSync(join(root, "ran-in.txt")), true, "a unit with no worktree runs the test command in the run root");
  assert.equal(existsSync(join(worktree, "ran-in.txt")), false, "the test command did not run in an unrelated worktree");
});

test("legacy-unit-commit-runs-in-root", (t) => {
  const plugin = spikePlugin(t);
  const repo = makeRepo({ ledger: SPIKE_LEDGER });
  writeSpikeUnit(repo.dir, repo.dir, { unit: "x", branch: "feat/my-slug" });

  const result = pbFrom(plugin, repo, "checkpoint", "--step", "spike-unit", "--from", SPIKE_KEY);

  assert.equal(result.code, 0, `the checkpoint commits, stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.equal(gitIn(repo.dir, "log", "-1", "--format=%s"), "chore: try the probe", "a unit with no worktree commits in the run root");
});

// Scenario: state-stays-in-root

test("state-files-written-in-root", (t) => {
  const { root, worktree } = rootWithOpenTaskAndWorktree(t);
  const ledgerPath = join(root, ".pairingbuddy", "run", "task", "ledger.json");

  const done = spawnSync(process.execPath, [CLI, "test", "--full"], { cwd: root, encoding: "utf8", timeout: 30_000 });

  assert.equal(done.status, 0, `pb test --full reads the root's test config and records the run, stderr: ${done.stderr}`);
  assert.equal(existsSync(join(worktree, "ran-in.txt")), true, "setup: the test command ran in the worktree, so the worktree is active");
  const { tests } = JSON.parse(readFileSync(ledgerPath, "utf8"));
  assert.equal(tests.full?.passed, true, "the full suite's record is written to the ledger under the root's .pairingbuddy/");
  assert.equal(existsSync(join(root, ".pairingbuddy", "run", "unit.json")), true, "the unit record stays under the root's .pairingbuddy/");
});

test("no-pairingbuddy-dir-in-worktree", (t) => {
  const { root, worktree } = rootWithOpenTaskAndWorktree(t);

  const done = spawnSync(process.execPath, [CLI, "test", "--full"], { cwd: root, encoding: "utf8", timeout: 30_000 });

  assert.equal(done.status, 0, `pb test --full records the run, stderr: ${done.stderr}`);
  assert.equal(existsSync(join(worktree, "ran-in.txt")), true, "setup: the test command ran in the worktree, so the worktree is active");
  assert.equal(existsSync(join(worktree, ".pairingbuddy")), false, "the verb run created no .pairingbuddy/ folder inside the worktree");
  assert.equal(existsSync(join(root, ".pairingbuddy", "run", "task", "ledger.json")), true, "the run's state stayed in the root's .pairingbuddy/");
});

// Scenario: workflows-spawn-in-worktree

test("agent-spawn-cwd-is-worktree", async () => {
  const worktree = join(tmpdir(), "pb-worktrees", "feat", "my-slug");
  // Only what the stage needs to run to its end: the agent's answer shape, not anything the cwd rule reads.
  const answer = { pb_key: "x", ambiguity: "", commit_subject: "chore: set x", files_changed: [], retype: "" };
  const args = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "set x" }, worktree };

  const { calls } = await runScript(CONFIG_STAGE, { args, agent: async () => answer });

  const cwds = calls.map(({ opts }) => opts.cwd);
  assert.notEqual(cwds.length, 0, "the stage spawned at least one agent");
  assert.deepEqual(cwds, cwds.map(() => worktree), "every agent the workflow spawns gets the unit's worktree as its cwd");
});

test("paths-root-is-worktree", async () => {
  const root = join(tmpdir(), "pb-run-root");
  const worktree = join(tmpdir(), "pb-worktrees", "feat", "my-slug");
  const args = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "set x" }, root, worktree };
  const prompts = [];
  // The first prompt is the one that carries the paths block; the stage is not run past it.
  const agent = async (prompt) => {
    prompts.push(prompt);
    throw new Error("stop after the first spawn");
  };

  await assert.rejects(runScript(INTAKE_STAGE, { args, agent }), /stop after the first spawn/);

  assert.ok(prompts[0].includes(`relative to ${worktree}`), "a path that does not start with / is relative to the unit's worktree, which is the agent's cwd");
  assert.deepEqual(
    JSON.parse(blockOf(prompts[0], "paths")),
    { human_guidance: join(root, ".pairingbuddy", "human-guidance.json") },
    "the state path the agent reads points at the root's .pairingbuddy/, not at the worktree",
  );
});

test("workflow-legacy-unit-uses-root", async () => {
  const root = join(tmpdir(), "pb-run-root");
  const answer = { pb_key: "x", ambiguity: "", commit_subject: "chore: set x", files_changed: [], retype: "" };
  const args = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "set x" }, root };
  const prompts = [];
  const stopAfterFirstSpawn = async (prompt) => {
    prompts.push(prompt);
    throw new Error("stop after the first spawn");
  };

  const { calls } = await runScript(CONFIG_STAGE, { args, agent: async () => answer });
  await assert.rejects(runScript(INTAKE_STAGE, { args, agent: stopAfterFirstSpawn }), /stop after the first spawn/);

  assert.notEqual(calls.length, 0, "the stage spawned at least one agent");
  assert.deepEqual(calls.map(({ opts }) => opts.cwd), calls.map(() => undefined), "with no worktree no agent gets a cwd of its own, so it works in the run root");
  assert.ok(prompts[0].includes("relative to the project root"), "a path that does not start with / is relative to the run root");
  assert.deepEqual(
    JSON.parse(blockOf(prompts[0], "paths")),
    { human_guidance: join(root, ".pairingbuddy", "human-guidance.json") },
    "the state path the agent reads points at the root's .pairingbuddy/",
  );
});

// Scenario: setup-commands

const SETUP_MARKER = "setup-ran.txt";
const SETUP_COMMANDS = [`echo first >> ${SETUP_MARKER}`, `echo second >> ${SETUP_MARKER}`];

const withSetupCommands = (repo, setupCommands) => {
  const configPath = join(repo.dir, ".pairingbuddy", "test-config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  writeFileSync(configPath, JSON.stringify({ ...config, setup_commands: setupCommands }));
};

test("setup-commands-run-in-new-worktree", () => {
  const repo = makeRepo({ openTask: false, remote: true, staysAtRoot: true });
  withSetupCommands(repo, SETUP_COMMANDS);

  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");

  assert.equal(opened.code, 0, `pb unit open succeeds, stderr: ${opened.stderr}`);
  const { worktree } = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  assert.equal(readFileSync(join(worktree, SETUP_MARKER), "utf8"), "first\nsecond\n", "each setup command ran in order with the new worktree as its cwd");
  assert.equal(existsSync(join(repo.dir, SETUP_MARKER)), false, "no setup command ran in the run root");
});

test("setup-commands-run-once", () => {
  const repo = makeRepo({ openTask: false, remote: true, staysAtRoot: true });
  withSetupCommands(repo, SETUP_COMMANDS);
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open succeeds, stderr: ${opened.stderr}`);
  const { worktree } = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));

  const reopened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  const resolved = pb(repo, "snapshot");

  assert.notEqual(reopened.code, 0, "opening the same unit again is refused");
  assert.equal(resolved.code, 0, `pb snapshot resolves the open worktree, stderr: ${resolved.stderr}`);
  assert.equal(readFileSync(join(worktree, SETUP_MARKER), "utf8"), "first\nsecond\n", "reopening and resolving the worktree did not run the setup commands again");
});

test("setup-commands-absent-ok", () => {
  const repo = makeRepo({ openTask: false, remote: true, staysAtRoot: true });
  const config = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8"));
  assert.equal("setup_commands" in config, false, "setup: the test config names no setup_commands");

  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");

  assert.equal(opened.code, 0, `pb unit open succeeds with no setup_commands, stderr: ${opened.stderr}`);
  const { worktree } = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  assert.equal(existsSync(worktree), true, "the worktree was opened");
  assert.equal(existsSync(join(worktree, SETUP_MARKER)), false, "no setup step ran in the worktree");
});

test("setup-commands-config-validated", () => {
  const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/test-config.schema.json", import.meta.url), "utf8"));
  const repo = makeRepo({ openTask: false, remote: true, staysAtRoot: true });
  const config = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8"));
  assert.deepEqual(violations(schema, config), [], "setup: the fixture's own test config validates before setup_commands are added");

  const accepted = violations(schema, { ...config, setup_commands: ["npm ci", "npm run build"] });
  const notAnArray = violations(schema, { ...config, setup_commands: "npm ci" });
  const notStrings = violations(schema, { ...config, setup_commands: ["npm ci", 5] });

  assert.deepEqual(accepted, [], "setup_commands given as an array of strings validates");
  assert.ok(notAnArray.some((message) => /setup_commands/.test(message)), `a setup_commands given as a string is rejected, naming it: ${JSON.stringify(notAnArray)}`);
  assert.ok(notStrings.some((message) => /setup_commands/.test(message)), `a setup_commands array holding a number is rejected, naming it: ${JSON.stringify(notStrings)}`);
});

// Scenario: end-to-end-in-worktree

test("run-writes-only-in-worktree", (t) => {
  const plugin = spikePlugin(t);
  const { repo, root, worktree } = repoWithSpikeUnitInWorktree(t, { remote: true });
  // The runner is only in the worktree: a test run anywhere else cannot find it.
  writeFileSync(join(worktree, "fake.mjs"), 'import { appendFileSync } from "node:fs";\nappendFileSync("ran-in.txt", process.cwd() + "\\n");\n');
  const rootHead = gitIn(root, "rev-parse", "HEAD");
  const rootStatus = gitIn(root, "status", "--porcelain");

  const tested = pb(repo, "test", "--full");
  const checkpointed = pbFrom(plugin, repo, "checkpoint", "--step", "spike-unit", "--from", SPIKE_KEY);

  assert.equal(tested.code, 0, `pb test --full from the root succeeds, stderr: ${tested.stderr}`);
  assert.equal(checkpointed.code, 0, `the checkpoint from the root commits, stdout ${checkpointed.stdout}, stderr ${checkpointed.stderr}`);
  assert.equal(gitIn(worktree, "log", "-1", "--format=%s"), "chore: try the probe", "the commit exists in the worktree");
  assert.equal(gitIn(worktree, "show", "--name-only", "--format=", "HEAD"), "spike/u1/try.py", "the worktree's commit holds the file the unit wrote");
  assert.equal(existsSync(join(worktree, "ran-in.txt")), true, "the test run happened in the worktree");
  assert.equal(gitIn(root, "rev-parse", "HEAD"), rootHead, "the root checkout has no new commit");
  assert.equal(gitIn(root, "status", "--porcelain"), rootStatus, "the root checkout has no source changes");
  assert.equal(existsSync(join(root, "spike")), false, "the unit's file is not in the root checkout");
  assert.equal(existsSync(join(root, "ran-in.txt")), false, "the test run left nothing in the root checkout");
});
