// pb runs a long verb as a detached job and tells that job where to write its exit code (PB_JOB_DONE). The job runs the
// project's suite, and pb's own suite starts pb CLIs: a nested pb that inherited the setting wrote the real job's done
// file when it exited, so the waiting caller took that as the suite's result and came back empty while the suite ran on
// (T11w, 2026-12-12). Nothing pb sets for itself reaches a command it runs for the project: tests, lint commands.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { PRIVATE_ENV, projectEnv } from "../../shared-node/child-env.mjs";
import { recordJobExit } from "../../shared-node/long-job.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// A suite that logs its start and what it inherited, then runs `nested` pb verbs the way pb's own tests do, logging
// each one's exit code and error output, then waits `ms` and passes.
const suiteScript = ({ nested, ms }) => `
import { appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const seen = Object.keys(process.env).filter((name) => ${JSON.stringify(PRIVATE_ENV.names)}.includes(name) || ${JSON.stringify(PRIVATE_ENV.prefixes)}.some((p) => name.startsWith(p)));
appendFileSync("calls.jsonl", JSON.stringify({ seen }) + "\\n");
for (let i = 0; i < ${nested}; i += 1) {
  const r = spawnSync(process.execPath, [${JSON.stringify(CLI)}, "status", "--json"], { encoding: "utf8" });
  appendFileSync("nested.jsonl", JSON.stringify({ code: r.status, stderr: r.stderr }) + "\\n");
}
await new Promise((resolve) => setTimeout(resolve, ${ms}));
`;

const lintScript = `
import { appendFileSync } from "node:fs";
const seen = Object.keys(process.env).filter((name) => ${JSON.stringify(PRIVATE_ENV.names)}.includes(name) || ${JSON.stringify(PRIVATE_ENV.prefixes)}.some((p) => name.startsWith(p)));
appendFileSync("lint.jsonl", JSON.stringify({ seen }) + "\\n");
`;

function makeRepo({ nested = 1, ms = 300, lint = false } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-job-env-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  const config = {
    source_directory: ".",
    runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } },
    default_runner: "fake",
    ...(lint ? { lint_commands: ["node lint.mjs"] } : {}),
  };
  const configText = JSON.stringify(config);
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  writeFileSync(join(dir, "fake.mjs"), suiteScript({ nested, ms }));
  writeFileSync(join(dir, "lint.mjs"), lintScript);
  writeLedger(join(taskDir, "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: null,
    owner: { sessionId: null, lastSeen: null }, task: "job env", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
  });
  const lines = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  return { dir, calls: () => lines("calls.jsonl"), nested: () => lines("nested.jsonl"), lint: () => lines("lint.jsonl") };
}

// The caller as a person or a session runs it: with pb's own settings, the way a shell under a pb run would have them.
function pb(repo, args, extraEnv = {}) {
  const env = { ...process.env, PB_JOB_WAIT_MS: "20000", PAIRINGBUDDY_GATE_TRACE: "1", ...extraEnv };
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env, timeout: 60_000 });
  return { code: status, stdout, stderr };
}

test("a full suite whose tests run a pb verb returns the suite's own result, and the suite ran once", () => {
  const repo = makeRepo({ nested: 1, ms: 1500 });
  const result = pb(repo, ["test", "--full"]);
  assert.equal(result.code, 0, result.stderr);
  assert.notEqual(result.stdout.trim(), "", "the caller gets the suite's result, not an empty answer");
  const record = JSON.parse(result.stdout);
  assert.equal(record.key, "full");
  assert.equal(record.passed, true);
  assert.equal(repo.calls().length, 1, "the suite ran once");
});

test("the tests a job runs, and the pb verbs they start, inherit none of pb's private settings", () => {
  const repo = makeRepo({ nested: 2 });
  const result = pb(repo, ["test", "--full"]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(repo.calls().map(({ seen }) => seen), [[]]);
  const nested = repo.nested();
  assert.equal(nested.length, 2);
  for (const run of nested) {
    assert.doesNotMatch(run.stderr, /ENOENT|\.done\.tmp/, "a nested pb exits clean");
  }
});

test("a lint command the full suite runs inherits none of pb's private settings", () => {
  const repo = makeRepo({ nested: 0, lint: true });
  const result = pb(repo, ["test", "--full"]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(repo.lint().map(({ seen }) => seen), [[]]);
});

test("a pb run in place, as a test of pb runs it, inherits nothing private either", () => {
  const repo = makeRepo({ nested: 1 });
  // In place: the caller's own wait bound and a job setting it was handed must not reach the suite.
  const result = pb(repo, ["test", "--full"], { PB_JOB_DONE: join(repo.dir, "missing-dir", "x.done") });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(repo.calls().map(({ seen }) => seen), [[]]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
});

test("the private list names the job's settings, pb's own switches, node's test context and a hook's git settings", () => {
  for (const name of ["PB_JOB_DONE", "PB_JOB_WAIT_MS", "NODE_TEST_CONTEXT", "CLAUDE_PLUGIN_ROOT", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) assert.ok(PRIVATE_ENV.names.includes(name), name);
  assert.ok(PRIVATE_ENV.prefixes.includes("PAIRINGBUDDY_"));
  const env = projectEnv({ PATH: "/bin", HOME: "/h", PB_JOB_DONE: "x", PAIRINGBUDDY_SOLO: "true", GIT_DIR: "/g", NODE_TEST_CONTEXT: "child", CLAUDE_PLUGIN_ROOT: "/p" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h" });
});

test("a job whose done folder is gone records nothing and exits clean", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-job-done-")));
  tempDirs.push(dir);
  const script = join(dir, "exit.mjs");
  const moduleUrl = new URL("../../shared-node/long-job.mjs", import.meta.url).href;
  writeFileSync(script, `import { recordJobExit } from ${JSON.stringify(moduleUrl)};\nrecordJobExit(${JSON.stringify(join(dir, "gone", "x.done"))});\n`);
  const run = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, "");
  assert.equal(typeof recordJobExit, "function");
});
