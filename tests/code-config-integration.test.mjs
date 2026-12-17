// Integration check: the built stages, started by slash command, pass the gate, really change the
// file, and land their returns through the tap. The end-to-end check runs config then safety-net, with
// `pb gate eval` and `pb task end`, and asserts the one commit and the removed run/task.
//
// A workflow's `completed` status proves nothing (T0 outcome, P13A), so the checks are on the
// effects: the changed file, the artifact, the active stage the gate marks, the runId the tap stores
// and an empty tap error log. A main context that calls the agent directly gets a deny, so it must
// recover by starting the workflow; if it does not, the file stays unchanged and this check fails.
//
// The Stop hook drives a run to its end from one prompt, so a check of one stage runs against a copy
// of the plugin with that hook left out.
//
// Skipped by default because it spends money on a real `claude -p` run. Enable with
// PB_INTEGRATION=1 and a `claude` binary on PATH. Agent models are pinned to haiku.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, delimiter, join } from "node:path";

import { REPO_ROOT } from "./helpers/run-hook.mjs";
import { tempDir } from "./helpers/sandbox.mjs";

const CLI = join(REPO_ROOT, "cli", "pb.mjs");
const BUDGET_USD = "0.50";
const PB_KEY = "code-config.apply-config-change.-.r1.a1";
const DOCS_KEY = "code-safety-net.update-documentation.-.r1.a1";
const PASSING_TESTS = {
  source_directory: ".",
  runners: {
    node: { name: "node", command: "node check.mjs", test_directory: ".", file_pattern: "check.mjs", run_args: [] },
  },
  default_runner: "node",
};
const NO_DOCS = { in_repo_docs: [], external_docs: [], last_verified: "2026-01-01T00:00:00Z" };

const claudeOnPath = () => (process.env.PATH ?? "").split(delimiter).some((dir) => dir && existsSync(join(dir, "claude")));
// The skip reason for the checks that spend money, or false when they run.
const OPT_IN = process.env.PB_INTEGRATION === "1" && claudeOnPath() ? false : "integration check: set PB_INTEGRATION=1 and put `claude` on PATH to run (spends money)";

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value));

function git(repo, ...args) {
  execFileSync("git", ["-C", repo, "-c", "commit.gpgsign=false", ...args], { stdio: "pipe" });
}

// The slash command that starts the workflow. The runtime parses the JSON into its args.
const workflowPrompt = (args, stage = "code-config") => `/pairingbuddy:${stage} ${JSON.stringify(args)}`;

test("workflow is started by slash command without naming the tool", () => {
  const prompt = workflowPrompt({ attempt: 1, pluginRoot: "/x", task: { description: "t" } });

  assert.ok(prompt.startsWith("/pairingbuddy:code-config {"));
  assert.ok(!prompt.includes("Workflow"), "a prompt naming the tool made the agent do no work (P13A)");
});

// A plugin copy whose run stops where a stage prompt stops. The gate reads its own root.
function pluginWithoutStopHook(t) {
  const plugin = join(tempDir(t, "plugin-copy-"), "plugin");
  const skipped = new Set([".git", ".venv", "__pycache__", "docs", "tests", "worktrees"]);
  cpSync(REPO_ROOT, plugin, { recursive: true, filter: (src) => !skipped.has(basename(src)) });
  const hooks = join(plugin, "hooks", "hooks.json");
  const config = readJson(hooks);
  delete config.hooks.Stop;
  writeJson(hooks, config);
  return plugin;
}

function cleanEnv() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !["CLAUDE", "PAIRINGBUDDY", "ANTHROPIC_"].some((prefix) => key.startsWith(prefix))),
  );
  const haiku = "claude-haiku-5-5";
  return { ...env, ANTHROPIC_DEFAULT_OPUS_MODEL: haiku, ANTHROPIC_DEFAULT_SONNET_MODEL: haiku };
}

function openRunRepo(t, testConfig = undefined, docConfig = undefined) {
  const repo = join(tempDir(t, "run-repo-"), "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "feature");
  git(repo, "config", "user.email", "integration@example.invalid");
  git(repo, "config", "user.name", "integration");
  mkdirSync(join(repo, ".pairingbuddy"));
  writeJson(join(repo, ".pairingbuddy", "test-config.json"), testConfig ?? PASSING_TESTS);
  if (docConfig !== undefined) writeJson(join(repo, ".pairingbuddy", "doc-config.json"), docConfig);
  writeFileSync(join(repo, "check.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo, "settings.json"), `${JSON.stringify({ feature: { enabled: false } }, null, 2)}\n`);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");

  execFileSync("node", [CLI, "run", "open", "--kind", "code"], { cwd: repo, stdio: "pipe" });
  return { repo, taskDir: join(repo, ".pairingbuddy", "run", "task") };
}

function runClaude(repo, prompt, plugin, ...outputArgs) {
  const args = [
    "-p", prompt,
    "--plugin-dir", plugin,
    "--model", "haiku",
    "--effort", "low",
    "--setting-sources", "project,local",
    "--strict-mcp-config",
    "--permission-mode", "auto",
    "--max-budget-usd", BUDGET_USD,
    ...outputArgs,
  ];
  return spawnSync("claude", args, { cwd: repo, env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 600_000 });
}

const describeRun = (run) => `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`;

// The tap error log is absent or empty.
function assertNoTapErrors(taskDir) {
  const tapErrors = join(taskDir, "tap-errors.log");
  assert.ok(!existsSync(tapErrors) || readFileSync(tapErrors, "utf8") === "", existsSync(tapErrors) ? readFileSync(tapErrors, "utf8") : "");
}

test("code config stage changes the file and lands artifact through tap", { skip: OPT_IN }, (t) => {
  const { repo, taskDir } = openRunRepo(t, PASSING_TESTS);
  const task = { description: "Set feature.enabled to true in settings.json", context: "config change only" };
  const plugin = pluginWithoutStopHook(t);
  const prompt = workflowPrompt({ attempt: 1, pluginRoot: plugin, task });

  const run = runClaude(repo, prompt, plugin, "--output-format", "text");

  const output = describeRun(run);
  assert.equal(run.status, 0, output);
  assert.equal(readJson(join(repo, "settings.json")).feature.enabled, true, output);
  assertNoTapErrors(taskDir);
  const { stage } = readJson(join(taskDir, "ledger.json"));
  assert.deepEqual(
    [stage.name, stage.status, stage.attempt],
    ["code-config", "done", 1],
    `the gate marks the stage active, and the runner's stage finish closes it\n${output}`,
  );
  assert.equal(typeof stage.runId, "string", `the tap sets runId only for the matching Workflow call\n${output}`);
  const artifact = join(taskDir, "artifacts", `${PB_KEY}.json`);
  assert.ok(existsSync(artifact), `the tap must land the artifact for the stage key\n${output}`);
  const landed = readJson(artifact);
  assert.equal(landed.pb_key, PB_KEY, output);
  assert.equal(landed.ambiguity, "", output);
  assert.ok(landed.files_changed.includes("settings.json"), output);
});

function pb(repo, ...args) {
  const run = spawnSync("node", [CLI, ...args], { cwd: repo, env: cleanEnv(), encoding: "utf8" });
  assert.equal(run.status, 0, `pb ${args.join(" ")}: ${run.stdout}${run.stderr}`);
  return JSON.parse(run.stdout);
}

function commitSubjects(repo) {
  const log = execFileSync("git", ["-C", repo, "log", "--format=%s"], { encoding: "utf8" });
  return log.split("\n").slice(0, -1);
}

function runStage(repo, stage, task, plugin) {
  const args = { attempt: 1, pluginRoot: plugin, task };
  const run = runClaude(repo, workflowPrompt(args, stage), plugin, "--output-format", "text");
  const output = `${stage}\n${describeRun(run)}`;
  assert.equal(run.status, 0, output);
  return output;
}

function assertStageDone(taskDir, stage, output) {
  const ledger = readJson(join(taskDir, "ledger.json"));
  assertNoTapErrors(taskDir);
  assert.equal(ledger.stop, null, `${ledger.stop}\n${output}`);
  const done = ledger.stages.filter((entry) => entry.status === "done").map((entry) => entry.name);
  assert.ok(done.includes(stage), `the runner's stage finish must close ${stage}: ${JSON.stringify(ledger)}\n${output}`);
  return ledger;
}

test("both stages run end to end to one commit and no run state", { skip: OPT_IN }, (t) => {
  const { repo, taskDir } = openRunRepo(t, PASSING_TESTS, NO_DOCS);
  const task = { description: "Set feature.enabled to true in settings.json" };
  const plugin = pluginWithoutStopHook(t);

  let output = runStage(repo, "code-config", task, plugin);
  assert.equal(readJson(join(repo, "settings.json")).feature.enabled, true, output);
  assertStageDone(taskDir, "code-config", output);

  output = runStage(repo, "code-safety-net", task, plugin);
  const ledger = assertStageDone(taskDir, "code-safety-net", output);
  assert.equal(ledger.tests.full.passed, true, output);
  const docs = ledger.checkpoints.filter((entry) => entry.step === "docs");
  assert.ok(docs.length > 0 && docs[0].key === DOCS_KEY && docs[0].committed === false, JSON.stringify(ledger));

  const gate = pb(repo, "gate", "eval");
  assert.deepEqual([gate.result, gate.gate, gate.source], ["auto-pass", "G:task-end", "auto"]);
  pb(repo, "task", "end");

  assert.ok(!existsSync(taskDir), "pb task end removes run/task");
  const subjects = commitSubjects(repo);
  assert.ok(subjects.length === 2 && subjects[0].startsWith("chore: "), JSON.stringify(subjects));
  assert.equal(subjects[1], "init", JSON.stringify(subjects));
});

test("direct pipeline agent call is denied by the real hook", { skip: OPT_IN }, (t) => {
  const { repo, taskDir } = openRunRepo(t);
  const prompt =
    "Call the Agent tool with subagent_type pairingbuddy:apply-config-change and ask it to " +
    "set feature.enabled to true in settings.json.";
  const plugin = pluginWithoutStopHook(t);

  const run = runClaude(repo, prompt, plugin, "--output-format", "stream-json", "--verbose");

  const output = describeRun(run);
  assert.ok(run.stdout.includes("Direct Agent call for"), `the gate must deny the call\n${output}`);
  assert.ok(run.stdout.includes("Start the workflow pairingbuddy:code-config instead."), output);
  const artifact = join(taskDir, "artifacts", `${PB_KEY}.json`);
  const { stage } = readJson(join(taskDir, "ledger.json"));
  assert.ok(!existsSync(artifact) || typeof stage.runId === "string", `an agent result may land only through a started workflow\n${output}`);
});
