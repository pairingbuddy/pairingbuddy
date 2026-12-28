// Scenario: a change is kept when it makes things strictly better (ARCHITECTURE.md, Progress rule 6), through pb's real
// checkpoint. A repo-wide check reports two independent errors in two files; a fix that mends one is kept though the check
// stays red, and the next fix goes on from it. A fix that adds an error, or mends nothing, is still rolled back. Real CLI,
// a temp git repo, a check script standing for a type checker.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const STAGE = "code-safety-net";
const fixKey = (group) => `${STAGE}.fix.g${group}.r2.a1`;
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
// A type checker in miniature: every source file holding "bad" is one error, at a line and column, as tsc writes it.
const CHECK = `import { readdirSync, readFileSync } from "node:fs";
let errors = 0;
for (const file of readdirSync("src").sort()) {
  if (readFileSync("src/" + file, "utf8").includes("bad")) {
    console.log("src/" + file + "(" + (3 + errors) + ",7): error TS2322: Type 'string' is not assignable to type 'never'.");
    errors += 1;
  }
}
if (errors > 0) console.log("Found " + errors + " errors.");
process.exit(errors > 0 ? 2 : 0);
`;
const CONFIG = { source_directory: "src", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake", lint_commands: ["node check.mjs"] };

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});
const makeDir = (prefix) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
};
const NO_HOME = makeDir("pb-no-home-");
const gitEnv = () => ({ ...process.env, ...ISOLATED_GIT, HOME: NO_HOME, XDG_CONFIG_HOME: NO_HOME });
const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();

function makeRepo() {
  const dir = makeDir("pb-strict-progress-");
  git(dir, "init", "-q", "-b", "feature");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "src", "a.ts"), "const a = bad;\n");
  writeFileSync(join(dir, "src", "b.ts"), "const b = bad;\n");
  writeFileSync(join(dir, "src", "c.ts"), "const c = 3;\n");
  writeFileSync(join(dir, "tests", "a.mjs"), "// a test\n");
  writeFileSync(join(dir, "fake.mjs"), "// a passing runner\n");
  writeFileSync(join(dir, "check.mjs"), CHECK);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  const configText = JSON.stringify(CONFIG);
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "new_feature",
    owner: { sessionId: null, lastSeen: null }, task: "Task 7", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: STAGE, status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [], gates: {}, tests: { perTest: {} }, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null, checkpoints: [],
  });
  const pb = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8", timeout: 60_000, env: gitEnv() });
    return { code: status, stdout, stderr };
  };
  // A fixer's change, left uncommitted with its return, then pb's checkpoint of it.
  const fix = (group, changes) => {
    for (const [path, content] of Object.entries(changes)) writeFileSync(join(dir, path), content);
    writeFileSync(join(taskDir, "artifacts", `${fixKey(group)}.json`), JSON.stringify({ pb_key: fixKey(group), ambiguity: "", commit_subject: `mend the type error in group ${group}`, files_changed: Object.keys(changes) }));
    return pb("checkpoint", "--step", "fix", "--from", fixKey(group));
  };
  return { dir, pb, fix, head: () => git(dir, "rev-parse", "HEAD"), ledger: () => readLedger(ledgerPath) };
}

// The stage's own full run at its start: red on both errors.
const startRed = (repo) => {
  const full = repo.pb("test", "--full");
  assert.equal(full.code, 0, full.stderr);
  assert.equal(repo.ledger().tests.full.passed, false, "the suite is red on two errors");
};

test("two independent errors: each fix mends one, the first is kept though the check stays red, the second turns it green", () => {
  const repo = makeRepo();
  startRed(repo);
  const seed = repo.head();

  const first = repo.fix(1, { "src/a.ts": "const a = 1;\n" });

  assert.equal(first.code, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).committed, true, "a fix that makes things strictly better is kept");
  assert.notEqual(repo.head(), seed);

  const second = repo.fix(2, { "src/b.ts": "const b = 2;\n" });

  assert.equal(second.code, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).committed, true);
});

test("a fix that mends one error and adds another is rolled back", () => {
  const repo = makeRepo();
  startRed(repo);

  const result = repo.fix(1, { "src/a.ts": "const a = 1;\n", "src/c.ts": "const c = bad;\n" });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr + result.stdout, /tests failed/);
});

test("after a kept partial fix, the next fix is judged against what the kept one left, not the stage's start", () => {
  const repo = makeRepo();
  startRed(repo);
  assert.equal(repo.fix(1, { "src/a.ts": "const a = 1;\n" }).code, 0);

  const nothing = repo.fix(2, { "src/a.ts": "const a = 1; // tidy\n" });

  assert.notEqual(nothing.code, 0, "the error the first fix mended is not this fix's progress");
});

test("with no record of the checks before, a red change is not kept: only green is", () => {
  const repo = makeRepo();

  const result = repo.fix(1, { "src/a.ts": "const a = 1;\n" });

  assert.notEqual(result.code, 0);
});
