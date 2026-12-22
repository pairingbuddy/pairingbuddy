import { test } from "node:test";
import { startArgs } from "./start-args.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readLedger, validateLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { COMMIT_FAILED } from "../../shared-node/verbs.mjs";
import { pbJson } from "./pb-json.mjs";

const PB = new URL("../../cli/pb.mjs", import.meta.url).pathname;
const PLUGIN = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const LEDGER_MODULE = new URL("../../shared-node/ledger.mjs", import.meta.url).href;
const CONFIG = `${JSON.stringify({ runners: { pytest: { command: "pytest", test_directory: "tests", run_args: [] } }, default_runner: "pytest" })}\n`;

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

// Every temp directory is removed when the test that asked for it ends.
function tempDir(t, prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeRepo(t, { branch = "feature/x", initialBranch = "main", config = CONFIG } = {}) {
  const dir = tempDir(t, "pb-open-");
  git(dir, "init", "-q", "-b", initialBranch);
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "T");
  git(dir, "config", "commit.gpgsign", "false");
  writeFileSync(join(dir, "README.md"), "x\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "init");
  if (branch !== initialBranch) git(dir, "checkout", "-q", "-b", branch);
  if (config !== null) {
    mkdirSync(join(dir, ".pairingbuddy"));
    writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), config);
  }
  return dir;
}

function pb(cwd, ...args) {
  return spawnSync("node", [PB, ...args], { cwd, encoding: "utf8" });
}

const open = (cwd, ...extra) => pb(cwd, "run", "open", "--kind", "code", ...extra);
const runDir = (root) => join(root, ".pairingbuddy", "run", "task");
const ledgerPath = (root) => join(runDir(root), "ledger.json");
const unitPath = (root) => join(root, ".pairingbuddy", "run", "unit.json");
// Ends the run the way `pb task end` does: removes the run directory.
const endRun = (root) => rmSync(runDir(root), { recursive: true, force: true });

function assertCleanRefusal(r, pattern) {
  assert.notEqual(r.status, 0, "exit code must be non-zero");
  assert.match(r.stderr, pattern, "stderr must name the cause");
  assert.equal(r.status, 1, "a refusal exits 1");
  assert.doesNotMatch(r.stderr, /unexpected failure/, "the refusal is deliberate, not the catch-all branch");
  assert.doesNotMatch(r.stderr, /\n\s+at\s|node:internal|Error:/, "stderr must not contain a stack trace");
}

// run-open

test("open-writes-the-shim-a-human-line-names", (t) => {
  const root = makeRepo(t);

  const r = open(root);

  assert.equal(r.status, 0, r.stderr);
  const shim = join(root, ".pairingbuddy", "bin", "pb");
  assert.ok(statSync(shim).mode & 0o100, "the shim is executable");
  assert.doesNotMatch(git(root, "status", "--porcelain", "--untracked-files=all"), /\.pairingbuddy\/bin/, "its folder ignores itself");
  assert.match(readFileSync(shim, "utf8"), new RegExp(`exec node ${PB.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} "\\$@"`));
});

test("open-creates-run-task-layout", (t) => {
  const root = makeRepo(t);

  const r = open(root);

  assert.equal(r.status, 0, r.stderr);
  assert.ok(statSync(join(runDir(root), "artifacts")).isDirectory(), "artifacts/ exists");
  const ledger = readLedger(ledgerPath(root));
  assert.equal(validateLedger(ledger).valid, true, "ledger validates");
  assert.equal(ledger.kind, "code", "ledger records the kind");
  assert.equal(ledger.stage.startedAt, null, "no stage has started");
});

test("open-hashes-test-config", (t) => {
  const first = makeRepo(t);
  const second = makeRepo(t, { config: `${CONFIG}\n` });

  assert.equal(open(first).status, 0);
  assert.equal(open(second).status, 0);

  const expected = createHash("sha256").update(readFileSync(join(first, ".pairingbuddy", "test-config.json"))).digest("hex");
  assert.equal(readLedger(ledgerPath(first)).configHash, expected, "configHash is sha256 of the file bytes");
  assert.notEqual(readLedger(ledgerPath(second)).configHash, expected, "different config gives a different hash");
});

test("open-prints-one-line-json", (t) => {
  const root = makeRepo(t);

  const r = open(root);

  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^[^\n]+\n?$/, "stdout is exactly one line");
  assert.deepEqual(pbJson(r.stdout), { ok: true, kind: "code", branch: "feature/x", runDir: runDir(root) }, "the output contract");
});

test("open-from-subdirectory-uses-toplevel", (t) => {
  const root = makeRepo(t);
  const sub = join(root, "packages", "app");
  mkdirSync(sub, { recursive: true });

  const r = open(sub);

  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(ledgerPath(root)), "run dir is at the toplevel");
  assert.equal(existsSync(join(sub, ".pairingbuddy")), false, "no run dir in the subdirectory");
});

test("open-in-worktree-opens-its-own-run-dir", (t) => {
  const root = makeRepo(t);
  const wt = join(tempDir(t, "pb-wt-"), "wt");
  git(root, "worktree", "add", "-q", "-b", "feature/wt", wt);
  mkdirSync(join(wt, ".pairingbuddy"), { recursive: true });
  writeFileSync(join(wt, ".pairingbuddy", "test-config.json"), CONFIG);

  const r = open(wt);

  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(ledgerPath(wt)), "worktree has its own run dir");
  assert.equal(existsSync(runDir(root)), false, "main checkout has no run dir");
});

test("open-keeps-a-gitignore-that-is-already-there", (t) => {
  const root = makeRepo(t);
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "run", ".gitignore"), "custom\n");

  const r = open(root);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(root, ".pairingbuddy", "run", ".gitignore"), "utf8"), "custom\n", "an existing run/.gitignore is not overwritten");
});

test("runs-when-invoked-through-a-symlink", (t) => {
  const root = makeRepo(t);
  const link = join(tempDir(t, "pb-link-"), "pb-link.mjs");
  symlinkSync(PB, link);

  const r = spawnSync("node", [link, "run", "open", "--kind", "code"], { cwd: root, encoding: "utf8" });

  assert.equal(r.status, 0, r.stderr);
  assert.equal(pbJson(r.stdout).ok, true, "the symlinked entry point still runs main");
});

test("run-open-refuses-kind-refresh", (t) => {
  const root = makeRepo(t);

  const r = pb(root, "run", "open", "--kind", "refresh");

  assert.equal(r.status, 2, "a kind run open does not take is a usage error");
  assert.match(r.stderr, /usage: pb run open --kind code\|plan\|publish(?!\|)/, "stderr names the kinds run open takes, not refresh");
  assert.equal(existsSync(runDir(root)), false, "no run directory is opened");
});

test("an-unexpected-failure-exits-1-and-says-so", (t) => {
  const root = makeRepo(t);
  writeFileSync(join(root, ".pairingbuddy", "run"), "a file where the run directory should be");

  const r = open(root);

  assert.equal(r.status, 1, "exit 1");
  assert.match(r.stderr, /^pb: unexpected failure: /, "an error that is not a refusal is labelled unexpected");
});

// run-open-refusals

for (const branch of ["main", "master"]) {
  test(`refuses-${branch}`, (t) => {
    const root = makeRepo(t, { branch });

    const r = open(root);

    assertCleanRefusal(r, new RegExp(branch));
    assert.equal(existsSync(runDir(root)), false, "no run directory created");
  });
}

test("refuses-detached-head", (t) => {
  const root = makeRepo(t);
  git(root, "checkout", "-q", "--detach");

  const r = open(root);

  assertCleanRefusal(r, /no branch/i);
  assert.equal(existsSync(runDir(root)), false, "no run directory created");
});

test("refuses-second-open", (t) => {
  const root = makeRepo(t);
  assert.equal(open(root).status, 0);
  const before = readFileSync(ledgerPath(root));

  const r = open(root);

  assertCleanRefusal(r, /active|already/i);
  assert.deepEqual(readFileSync(ledgerPath(root)), before, "existing ledger unchanged");
});

for (const [name, config, pattern] of [
  ["no-run-args", JSON.stringify({ runners: { fake: { command: "x", test_directory: "tests" } }, default_runner: "fake" }), /run_args/],
  ["a-default-runner-that-is-not-configured", JSON.stringify({ runners: { fake: { command: "x", test_directory: "tests", run_args: [] } }, default_runner: "nope" }), /runner nope/],
  ["a-second-runner-that-is-broken", JSON.stringify({ runners: { fake: { command: "x", test_directory: "tests", run_args: [] }, other: { command: "", test_directory: "tests", run_args: [] } }, default_runner: "fake" }), /runner other/],
  ["invalid-json", "{not json", /not valid JSON/],
  ["no-runners", "{}", /runner/],
]) {
  test(`refuses-test-config-with-${name}-before-any-run-exists`, (t) => {
    const dir = makeRepo(t, { config });

    assertCleanRefusal(open(dir), pattern);

    assert.equal(existsSync(runDir(dir)), false, "a refused open leaves no run behind");
  });
}

test("refuses-missing-test-config", (t) => {
  const root = makeRepo(t, { config: null });

  const r = open(root);

  assertCleanRefusal(r, /test-config\.json/);
  assert.equal(existsSync(runDir(root)), false, "no run directory created");
});

test("refuses-outside-git-repo", (t) => {
  const dir = tempDir(t, "pb-nogit-");

  const r = open(dir);

  assertCleanRefusal(r, /no git repository/i);
  assert.deepEqual(readdirSync(dir), [], "nothing created");
});

test("refuses-missing-or-unknown-kind", (t) => {
  const root = makeRepo(t);

  const missing = pb(root, "run", "open");
  const unknown = pb(root, "run", "open", "--kind", "bogus");

  for (const r of [missing, unknown]) {
    assert.equal(r.status, 2, "usage errors exit 2");
    assert.match(r.stderr, /usage/i, "stderr shows the usage");
    assert.doesNotMatch(r.stderr, /unexpected failure/);
  }
  assert.equal(existsSync(runDir(root)), false, "no run directory created");
});

test("open-accepts-kind-plan", (t) => {
  const root = makeRepo(t);

  const r = pb(root, "run", "open", "--kind", "plan");

  assert.equal(r.status, 0, r.stderr);
  assert.equal(readLedger(ledgerPath(root)).kind, "plan", "the ledger records the plan kind");
});

test("unknown-verb-is-a-usage-error", (t) => {
  const root = makeRepo(t);

  const r = pb(root, "bogus", "verb");

  assert.equal(r.status, 2, "usage errors exit 2");
  assert.match(r.stderr, /unknown verb/i);
  assert.equal(existsSync(runDir(root)), false, "no run directory created");
});

for (const verb of [["toString"], ["constructor"], ["__proto__"], ["hasOwnProperty"]]) {
  test(`inherited-property-${verb.join("-")}-is-not-a-verb`, (t) => {
    const root = makeRepo(t);

    const r = pb(root, ...verb);

    assert.equal(r.status, 2, "only own VERBS entries are verbs");
    assert.match(r.stderr, /unknown verb/i);
    assert.equal(r.stdout, "", "nothing is printed to stdout");
  });
}

// run-open-structure
test("importing-pb-does-not-run-main-and-the-kinds-are-shared", (t) => {
  const root = makeRepo(t);
  const script = `
    const pbModule = await import(${JSON.stringify(PB)});
    const ledgerModule = await import(${JSON.stringify(LEDGER_MODULE)});
    console.log(JSON.stringify({ same: pbModule.KINDS === ledgerModule.KINDS, kinds: ledgerModule.KINDS }));
  `;

  const r = spawnSync("node", ["--input-type=module", "-e", script], { cwd: root, encoding: "utf8" });

  assert.equal(r.status, 0, `importing must not run main or exit: ${r.stderr}`);
  assert.deepEqual(pbJson(r.stdout), { same: true, kinds: ["code", "plan", "publish", "refresh"] }, "pb.mjs and ledger.mjs export one KINDS constant");
});

test("open-writes-a-gitignore-that-hides-run-state", (t) => {
  const root = makeRepo(t);

  const r = open(root);

  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(join(root, ".pairingbuddy", "run", ".gitignore"), "utf8"), /^\*$/m, "run/.gitignore ignores everything");
  assert.doesNotMatch(git(root, "status", "--porcelain", "-uall"), /run/, "git does not see run state");
});

// run-open-refusals
test("refuses-when-run-task-exists-even-without-a-ledger", (t) => {
  const root = makeRepo(t);
  mkdirSync(join(runDir(root), "artifacts"), { recursive: true });
  writeFileSync(join(runDir(root), "leftover.txt"), "from an earlier run");

  const r = open(root);

  assertCleanRefusal(r, /active|already/i);
  assert.deepEqual(readdirSync(runDir(root)).sort(), ["artifacts", "leftover.txt"], "the existing directory is untouched and nothing leaks in");
});

for (const branch of ["MAIN", "Master"]) {
  test(`refuses-${branch}-case-insensitively`, (t) => {
    const root = makeRepo(t, { branch, initialBranch: branch });

    const r = open(root);

    assertCleanRefusal(r, new RegExp(branch));
    assert.equal(existsSync(runDir(root)), false, "no run directory created");
  });
}

test("refuses-main-when-a-tag-is-also-named-main", (t) => {
  const root = makeRepo(t, { branch: "main" });
  git(root, "tag", "main");

  const r = open(root);

  assertCleanRefusal(r, /main/);
  assert.equal(existsSync(runDir(root)), false, "no run directory created");
});

test("allows-a-branch-that-merely-contains-main", (t) => {
  const root = makeRepo(t, { branch: "feature/main-menu" });

  const r = open(root);

  assert.equal(r.status, 0, r.stderr);
});

// run-open-concurrency
function spawnOpen(cwd) {
  return new Promise((resolve) => {
    const child = spawn("node", [PB, "run", "open", "--kind", "code"], { cwd });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("eight-concurrent-opens-give-exactly-one-winner", async (t) => {
  for (let round = 0; round < 4; round++) {
    const root = makeRepo(t);

    const results = await Promise.all(Array.from({ length: 8 }, () => spawnOpen(root)));

    const winners = results.filter((r) => r.status === 0);
    const losers = results.filter((r) => r.status !== 0);
    assert.equal(winners.length, 1, `round ${round}: exactly one open succeeds`);
    for (const r of losers) {
      assertCleanRefusal(r, /active|already/i);
    }
    const ledger = readLedger(ledgerPath(root));
    assert.equal(ledger.seq, 1, `round ${round}: the winner's ledger was written once and never overwritten`);
    assert.deepEqual(readdirSync(runDir(root)).sort(), ["artifacts", "ledger.json"], `round ${round}: losers left nothing behind`);
  }
});

function stopRun(root, stop = { reason: "the commit hook refused", seq: 1, code: COMMIT_FAILED }) {
  const path = ledgerPath(root);
  writeLedger(path, { ...readLedger(path), stop });
}

test("refuses the next task after a stop, naming the stop", (t) => {
  const repo = makeRepo(t);
  assert.equal(open(repo).status, 0);
  stopRun(repo);
  const before = readFileSync(ledgerPath(repo), "utf8");
  assertCleanRefusal(open(repo), /the run has stopped.*the commit hook refused/);
  assert.equal(readFileSync(ledgerPath(repo), "utf8"), before, "a refused open changes nothing");
});

test("the stop is the refusal even when the config would refuse too", (t) => {
  const repo = makeRepo(t);
  assert.equal(open(repo).status, 0);
  stopRun(repo);
  writeFileSync(join(repo, ".pairingbuddy", "test-config.json"), "{");
  assertCleanRefusal(open(repo), /the run has stopped/);
});

test("a stop refuses from a subdirectory and from a repository nested under the run", (t) => {
  const repo = makeRepo(t);
  assert.equal(open(repo).status, 0);
  stopRun(repo);
  const sub = join(repo, "sub");
  mkdirSync(sub);
  assertCleanRefusal(open(sub), /the run has stopped/);
  const nested = join(repo, "nested");
  mkdirSync(join(nested, ".pairingbuddy"), { recursive: true });
  git(nested, "init", "-q", "-b", "feature/y");
  git(nested, "-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "init");
  writeFileSync(join(nested, ".pairingbuddy", "test-config.json"), CONFIG);
  assertCleanRefusal(open(nested), /the run has stopped/);
});

test("with no stop an open run keeps its own refusal", (t) => {
  const repo = makeRepo(t);
  assert.equal(open(repo).status, 0);
  assertCleanRefusal(open(repo), /a run is already active/);
});

// ---------- the task ----------

const writeTask = (root, text) => writeFileSync(join(root, ".pairingbuddy", "task.json"), text);

test("run open stores the task from task.json, so a later turn has it, and clears a spike setup another run left", (t) => {
  const root = makeRepo(t);
  writeTask(root, JSON.stringify({ description: 'Set "port" to 9090' }));
  writeFileSync(join(root, ".pairingbuddy", "spike-config.json"), "{}");

  const r = open(root);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(pbJson(r.stdout).cleared, ["spike-config.json"], "named, never cleared silently");
  assert.equal(existsSync(join(root, ".pairingbuddy", "spike-config.json")), false, "pb spike setup never reads another run's setup");

  const ledger = readLedger(ledgerPath(root));
  assert.equal(ledger.task, 'Set "port" to 9090');
  assert.deepEqual(JSON.parse(readFileSync(join(root, ".pairingbuddy", "task.json"), "utf8")), { description: 'Set "port" to 9090', run_id: ledger.runId }, "stamped with the run that took it");
});

// The live case: a task.json an earlier run took (a Mend run's) is never a later run's task.
test("a task.json another run already took refuses, and no run opens", (t) => {
  const root = makeRepo(t);
  writeTask(root, JSON.stringify({ description: "Mend 2: resolve the conflicts", run_id: "an-earlier-run" }));

  assertCleanRefusal(open(root), /task\.json is the task of run an-earlier-run, which already opened from it, so it is left from another run/);
  assert.equal(existsSync(runDir(root)), false);
});

test("run open keeps the task's context beside its description", (t) => {
  const root = makeRepo(t);
  writeTask(root, JSON.stringify({ description: "Set the port", context: "It is in app.ini" }));

  assert.equal(open(root).status, 0);

  assert.equal(readLedger(ledgerPath(root)).task, "Set the port\n\nIt is in app.ini");
});

test("run open with no task.json stores no task", (t) => {
  const root = makeRepo(t);

  assert.equal(open(root).status, 0);

  assert.equal(readLedger(ledgerPath(root)).task, "");
});

for (const [name, text] of [["bad JSON", "{"], ["no description", "{}"], ["a blank description", '{"description":""}'], ["a null body", "null"]]) {
  test(`a task.json with ${name} refuses, and no run opens`, (t) => {
    const root = makeRepo(t);
    writeTask(root, text);

    assertCleanRefusal(open(root), /task\.json/);
    assert.equal(existsSync(runDir(root)), false);
  });
}

test("plain pb status gives no action, and any other argument is a usage error", (t) => {
  const root = makeRepo(t);
  assert.equal(open(root).status, 0);

  assert.equal(Object.hasOwn(pbJson(pb(root, "status").stdout), "action"), false);
  const usage = pb(root, "status", "--nope");
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage: pb status \[--action\]/);
  assert.equal(pb(root, "status", "--action", "x").status, 2);
});

test("pb status --action answers no run with exit 0, while plain status refuses", (t) => {
  const root = makeRepo(t);

  const r = pb(root, "status", "--action");

  assert.equal(r.status, 0, r.stderr);
  assert.equal(pbJson(r.stdout).run, null);
  assertCleanRefusal(pb(root, "status"), /no run here/);
});

test("pb status --action gives the next action, whose args the gate takes", (t) => {
  const root = makeRepo(t);
  writeTask(root, JSON.stringify({ description: "Set the port" }));
  assert.equal(open(root).status, 0);

  const { action, next } = pbJson(pb(root, "status", "--action").stdout);

  assert.deepEqual(next, { stage: "intake", attempt: 1 });
  assert.match(action, /Start the workflow pairingbuddy:intake by name; pb fills in its args/);
  assert.deepEqual(startArgs(root, "intake", PLUGIN), { attempt: 1, pluginRoot: PLUGIN, task: { description: "Set the port" } });
});

// ---------- a stop on a protected branch ----------

test("a stop is the refusal on a protected branch too, so the branch cannot hide it", (t) => {
  const root = makeRepo(t);
  assert.equal(open(root).status, 0);
  const ledger = readLedger(ledgerPath(root));
  writeLedger(ledgerPath(root), { ...ledger, stop: { reason: "hook refused the commit", seq: 1, code: COMMIT_FAILED } });
  git(root, "checkout", "-q", "main");

  assertCleanRefusal(open(root), /hook refused the commit/);
});

// mod/alert.ts keys alerts on the top-level ledger.runId, so run open must write one.
test("run-open-writes-run-id", (t) => {
  const root = makeRepo(t);

  const r = open(root);

  assert.equal(r.status, 0, r.stderr);
  const { runId } = readLedger(ledgerPath(root));
  assert.equal(typeof runId, "string", "runId is a top-level string");
  assert.notEqual(runId, "", "runId is non-empty");
});

test("two-run-opens-give-different-run-ids", (t) => {
  const root = makeRepo(t);
  writeTask(root, JSON.stringify({ description: "Set the port" }));
  assert.equal(open(root).status, 0);
  const first = readLedger(ledgerPath(root)).runId;
  endRun(root);
  writeTask(root, JSON.stringify({ description: "Set the port" }));

  const r = open(root);

  assert.equal(r.status, 0, r.stderr);
  const second = readLedger(ledgerPath(root)).runId;
  assert.notEqual(second, first, "a second open of the same task gets a new runId");
});

// ---------- run open --plan hands the plan's next task to the run ----------

const PLAN = [
  "## Tasks",
  "",
  "### Tracer 1: Skeleton",
  "",
  "#### PR: Parser",
  "",
  "- [ ] **Task 1: Parse units**",
  "",
  "  Read the unit headings.",
  "",
  "- [ ] **Task 2: Parse tasks**",
  "",
].join("\n");

// Writes a fresh open unit: `unit: null` means an open unit with no task recorded yet.
// The branch is the one makeRepo checks out by default.
// `overrides` replace fields of the fresh unit before it is written.
// Returns the unit it wrote.
function writeFreshUnit(root, overrides = {}) {
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  const freshUnit = {
    unit: null,
    plan: null,
    tracer: null,
    branch: "feature/x",
    base: "main",
    baseSha: git(root, "rev-parse", "HEAD"),
    configHash: "c",
    gitConfigHash: "g",
    tasks: [],
    commits: [],
    ...overrides,
  };
  writeFileSync(unitPath(root), JSON.stringify(freshUnit));
  return freshUnit;
}

// PLAN with its second task renamed so two boxes share the title "Task 1: Parse units".
const DUPLICATE_TITLE_PLAN = PLAN.replace("Task 2: Parse tasks", "Task 1: Parse units");

// A plan whose only task is a [HUMAN] task, so pb plan next stops at it.
const HUMAN_STOP_PLAN = [
  "## Tasks",
  "",
  "### Tracer 1: Skeleton",
  "",
  "#### PR: Release",
  "",
  "- [ ] **Task 1: [HUMAN] Sign the release**",
  "",
  "  Sign the release tag with the release key.",
  "",
].join("\n");

// Writes text (default PLAN) into the repo and returns its path relative to the repo root.
function writePlan(root, text = PLAN) {
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs", "plan.md"), text);
  return "docs/plan.md";
}

test("open-plan-sets-run-task-and-plan", (t) => {
  const root = makeRepo(t);
  const plan = writePlan(root);
  writeFreshUnit(root);

  const r = open(root, "--plan", plan);

  assert.equal(r.status, 0, r.stderr);
  const ledger = readLedger(ledgerPath(root));
  assert.deepEqual(ledger.plan, { path: plan, title: "Task 1: Parse units" }, "the ledger names the plan task to tick");
  assert.equal(ledger.task, "Task 1: Parse units\n\nRead the unit headings.", "the run's task is the title, a blank line, then the body");
  assert.deepEqual(JSON.parse(readFileSync(join(root, ".pairingbuddy", "task.json"), "utf8")), { description: "Task 1: Parse units", context: "Read the unit headings.", run_id: ledger.runId }, "task.json says the plan task, not one another run left");
});

test("open-plan-names-fresh-unit", (t) => {
  const root = makeRepo(t);
  const plan = writePlan(root);
  const freshUnit = writeFreshUnit(root);

  const r = open(root, "--plan", plan);

  assert.equal(r.status, 0, r.stderr);
  const unit = JSON.parse(readFileSync(unitPath(root), "utf8"));
  assert.deepEqual(unit, { ...freshUnit, unit: "Parser", plan, tracer: "Tracer 1: Skeleton" }, "only unit, plan and tracer change on the fresh unit");
});

test("open-plan-refuses-with-no-open-unit", (t) => {
  const root = makeRepo(t);
  const plan = writePlan(root);

  const r = open(root, "--plan", plan);

  assertCleanRefusal(r, /no unit is open/);
  assert.match(r.stderr, /unit open --type <type> --slug <slug>/, "the refusal names the command that opens a unit");
  assert.equal(existsSync(runDir(root)), false, "the refusal writes no run/task");
  assert.equal(existsSync(unitPath(root)), false, "the refusal writes no unit.json");
});

test("open-plan-refuses-format-problems", (t) => {
  const root = makeRepo(t);
  const plan = writePlan(root, DUPLICATE_TITLE_PLAN);
  writeFreshUnit(root);
  const unitBefore = readFileSync(unitPath(root));

  const r = open(root, "--plan", plan);

  assertCleanRefusal(r, /the plan has format problems/);
  assert.match(r.stderr, /2 tasks are titled "Task 1: Parse units"/, "the refusal names the duplicate title");
  assert.equal(existsSync(runDir(root)), false, "the refusal writes no run/task");
  assert.deepEqual(readFileSync(unitPath(root)), unitBefore, "unit.json is byte-identical");
});

test("open-plan-refuses-at-a-stop-writing-nothing", (t) => {
  const root = makeRepo(t);
  const plan = writePlan(root, HUMAN_STOP_PLAN);
  writeFreshUnit(root);
  const planNext = pb(root, "plan", "next", plan);
  const unitBefore = readFileSync(unitPath(root));

  const r = open(root, "--plan", plan);

  assertCleanRefusal(r, /Sign the release/);
  assert.equal(r.stderr, planNext.stderr, "the refusal is exactly what pb plan next says");
  assert.equal(existsSync(runDir(root)), false, "the refusal writes no run/task");
  assert.deepEqual(readFileSync(unitPath(root)), unitBefore, "unit.json is byte-identical");
});

test("open-plan-reports-the-stop-before-the-missing-unit", (t) => {
  const root = makeRepo(t);
  const plan = writePlan(root, HUMAN_STOP_PLAN);
  const planNext = pb(root, "plan", "next", plan);

  const r = open(root, "--plan", plan);

  assertCleanRefusal(r, /Sign the release/);
  assert.equal(r.stderr, planNext.stderr, "the refusal is exactly what pb plan next says");
  assert.doesNotMatch(r.stderr, /unit open/, "the refusal does not send anyone to open a unit");
  assert.equal(existsSync(runDir(root)), false, "the refusal writes no run/task");
  assert.equal(existsSync(unitPath(root)), false, "the refusal writes no unit.json");
});

test("open-plan-refuses-when-open-unit-names-another-unit-or-has-non-plan-records", async (t) => {
  await t.test("a unit already named for another unit is refused, naming both units", (t) => {
    const root = makeRepo(t);
    const plan = writePlan(root);
    writeFreshUnit(root, { unit: "Other", plan, tracer: "Tracer 1: Skeleton" });
    const unitBefore = readFileSync(unitPath(root));

    const r = open(root, "--plan", plan);

    assertCleanRefusal(r, /Other/);
    assert.match(r.stderr, /Parser/, "the refusal names the next task's unit");
    assert.equal(existsSync(runDir(root)), false, "the refusal writes no run/task");
    assert.deepEqual(readFileSync(unitPath(root)), unitBefore, "unit.json is byte-identical");
  });

  await t.test("a unit named Parser but from another plan is refused, naming both plan paths", (t) => {
    const root = makeRepo(t);
    const plan = writePlan(root);
    writeFreshUnit(root, { unit: "Parser", plan: "docs/other-plan.md", tracer: "Tracer 1: Skeleton" });
    const unitBefore = readFileSync(unitPath(root));

    const r = open(root, "--plan", plan);

    assertCleanRefusal(r, /docs\/other-plan\.md/);
    assert.ok(r.stderr.includes(plan), "the refusal names the plan the run open was given");
    assert.equal(existsSync(runDir(root)), false, "the refusal writes no run/task");
    assert.deepEqual(readFileSync(unitPath(root)), unitBefore, "unit.json is byte-identical");
  });

  await t.test("a fresh-looking unit with a non-plan task record is refused", (t) => {
    const root = makeRepo(t);
    const plan = writePlan(root);
    writeFreshUnit(root, { tasks: [{ title: "Fix the typo in the readme" }] });
    const unitBefore = readFileSync(unitPath(root));

    const r = open(root, "--plan", plan);

    assertCleanRefusal(r, /already holds a task that is not from a plan/);
    assert.match(r.stderr, /Publish or close it first/, "the refusal says what to do next");
    assert.equal(existsSync(runDir(root)), false, "the refusal writes no run/task");
    assert.deepEqual(readFileSync(unitPath(root)), unitBefore, "unit.json is byte-identical");
  });
});

test("open-plan-takes-the-next-task-of-the-unit-it-names", (t) => {
  const root = makeRepo(t);
  const plan = writePlan(root, PLAN.replace("- [ ] **Task 1: Parse units**", "- [x] **Task 1: Parse units**"));
  writeFreshUnit(root, { unit: "Parser", plan, tracer: "Tracer 1: Skeleton", tasks: [{ title: "Task 1: Parse units" }] });
  const unitBefore = readFileSync(unitPath(root));

  const r = open(root, "--plan", plan);

  assert.equal(r.status, 0, r.stderr);
  assert.match(readLedger(ledgerPath(root)).plan.title, /^Task 2: /, "the run opens on the second task");
  assert.deepEqual(readFileSync(unitPath(root)), unitBefore, "unit.json is byte-identical");
});

test("open-plan-refuses-when-every-unit-is-published", (t) => {
  const root = makeRepo(t);
  const plan = writePlan(root, [
    "## Tasks",
    "",
    "### Tracer 1: Skeleton",
    "",
    "#### PR: Parser",
    "",
    // the PR: line marks the only unit as published, so no unit is left to take
    "PR: https://example.com/pr/1 branch: x",
    "",
    "- [x] **Task 1: Parse units**",
    "",
    "- [x] **Task 2: Parse tasks**",
    "",
  ].join("\n"));
  writeFreshUnit(root);
  const unitBefore = readFileSync(unitPath(root));

  const r = open(root, "--plan", plan);

  assertCleanRefusal(r, /no task left/);
  assert.equal(existsSync(runDir(root)), false, "the refusal writes no run/task");
  assert.deepEqual(readFileSync(unitPath(root)), unitBefore, "unit.json is byte-identical");
});

test("open-plan-needs-a-plan-path", async (t) => {
  for (const args of [["--kind", "code", "--plan"], ["--plan", "--kind", "code"]]) {
    await t.test(`pb run open ${args.join(" ")}`, (t) => {
      const root = makeRepo(t);
      writePlan(root);
      writeFreshUnit(root);
      const unitBefore = readFileSync(unitPath(root));

      const r = pb(root, "run", "open", ...args);

      assert.equal(r.status, 2, `a missing --plan value is a usage error: ${r.stderr}`);
      assert.match(r.stderr, /--plan <plan\.md>/, "stderr names the flag and its value");
      assert.doesNotMatch(r.stderr, /unexpected failure/, "a usage error is not an unexpected failure");
      assert.equal(existsSync(runDir(root)), false, "no run/task is written");
      assert.deepEqual(readFileSync(unitPath(root)), unitBefore, "unit.json is byte-identical");
    });
  }
});

test("open-plan-only-with-kind-code", async (t) => {
  for (const kind of ["publish", "plan"]) {
    await t.test(`pb run open --kind ${kind} --plan <plan>`, (t) => {
      const root = makeRepo(t);
      const plan = writePlan(root);
      writeFreshUnit(root);
      const unitBefore = readFileSync(unitPath(root));

      const r = pb(root, "run", "open", "--kind", kind, "--plan", plan);

      assert.equal(r.status, 2, `--plan with --kind ${kind} is a usage error: ${r.stderr}`);
      assert.match(r.stderr, /--kind code \[--plan <plan\.md>\]/, "stderr names the only kind that takes --plan");
      assert.equal(existsSync(runDir(root)), false, "no run/task is written");
      assert.deepEqual(readFileSync(unitPath(root)), unitBefore, "unit.json is byte-identical");
    });
  }
});

// run-open: runner selectors, checked before any agent runs

// The unit pb unit open recorded, with the branch type it was opened with.
function openUnit(root, type) {
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(unitPath(root), JSON.stringify({ unit: null, plan: null, tracer: null, branch: "feature/x", base: "main", baseSha: git(root, "rev-parse", "HEAD"), configHash: "", gitConfigHash: null, tasks: [], commits: [], type }));
}

test("open-refuses-a-feature-whose-runner-cannot-run-one-test-and-says-what-to-add", (t) => {
  const root = makeRepo(t);
  openUnit(root, "feat");

  const r = open(root);

  assertCleanRefusal(r, /runner pytest has no selector_template/);
  assert.ok(r.stderr.includes('"selector_template": ["{test_file}::{test_function}"]'), `it says what to add for pytest: ${r.stderr}`);
  assert.ok(r.stderr.includes(".pairingbuddy/test-config.json"), "it names the file");
  assert.equal(existsSync(runDir(root)), false, "no run was opened");
});

test("open-names-the-selector-to-add-for-node-and-for-a-mod", (t) => {
  const runners = { js: { command: "node --test", test_directory: "tests", run_args: [] }, mod: { command: "node /p/cli/mod-test-one.mjs", test_directory: "mod", run_args: [] } };
  const root = makeRepo(t, { config: `${JSON.stringify({ runners, default_runner: "js" })}\n` });
  openUnit(root, "fix");

  const r = open(root);

  assertCleanRefusal(r, /runners js, mod have no selector_template/);
  assert.ok(r.stderr.includes('runner js: "selector_template": ["--test-name-pattern=^{test_function}$", "{test_file}"]'), r.stderr);
  assert.ok(r.stderr.includes('runner mod: "selector_template": ["{test_file}", "{test_function}"]'), r.stderr);
});

test("open-lets-a-chore-run-without-selectors", (t) => {
  const root = makeRepo(t);
  openUnit(root, "chore");

  assert.equal(open(root).status, 0);
});

// The curating-guidance skill records what it did with pb guidance record, onto the open unit, since no run is open yet
// when it runs. The run takes it over, so the task's report can say what happened to the guidance.
const unitWith = (root, curated) => {
  openUnit(root, "chore");
  const unit = JSON.parse(readFileSync(unitPath(root), "utf8"));
  writeFileSync(unitPath(root), JSON.stringify({ ...unit, curated }));
};

test("run open records the guidance curation on the ledger", (t) => {
  const dir = makeRepo(t);
  unitWith(dir, { mode: "auto", kept: 1, dropped: 2 });

  const r = open(dir);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readLedger(ledgerPath(dir)).guidance, { mode: "auto", kept: 1, dropped: 2 });
});

test("run open takes the curation record off the unit", (t) => {
  const dir = makeRepo(t);
  unitWith(dir, { mode: "auto", kept: 1, dropped: 0 });

  open(dir);

  assert.equal(JSON.parse(readFileSync(unitPath(dir), "utf8")).curated, undefined, "the next run never reads this task's record");
});

test("a doubt the curation left for the human becomes one of the open unit's questions for you", (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, ".pairingbuddy", "task.json"), `${JSON.stringify({ description: "Task 4: Baseline\n\nGoal: more" })}\n`);
  const doubt = "Entries 1 and 2 contradict: which test runner holds?";
  unitWith(dir, { mode: "auto", kept: 1, dropped: 0, doubt });

  const r = open(dir);

  assert.equal(r.status, 0, r.stderr);
  const { questions } = JSON.parse(readFileSync(unitPath(dir), "utf8"));
  assert.deepEqual(questions, [{ gate: "guidance", task: "Task 4: Baseline", step: "guidance carried over", ambiguity: doubt }]);
});
