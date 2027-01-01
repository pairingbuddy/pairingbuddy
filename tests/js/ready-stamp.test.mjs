// Scenario: one checkout runs every unit and pb switches it between unit branches. A branch that added a workspace
// dependency left node_modules and the built dist/ of the branch before, so every full run failed on "Cannot find package"
// and mends could not fix it (live). pb keeps the stamp of the state it last made ready (run/ready.json: the lock files and
// package manifests git tracks, and HEAD's tree), and after any pb command that moves HEAD it reruns the setup when the
// stamp differs. A lock file below the root derives its install with its own folder, and its workspace build. A red suite
// that is a resolution error reruns the setup once before anything mends it, and a parked unit stopped on one is retried
// once the setup ran again.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { derivedSetup, readyProblem } from "../../shared-node/ready.mjs";
import { READY_FILE, readyMove } from "../../shared-node/ready-stamp.mjs";
import { isResolutionError } from "../../shared-node/resolution-error.mjs";
import { staleStop } from "../../shared-node/stale-stop.mjs";
import { readStageInputs } from "../../shared-node/stage-inputs.mjs";
import { staysInRun } from "../../shared-node/parked-paths.mjs";
import { env, ignorePlan, makeRepo, pb, pbWithEnv, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { evalGate } from "./publish-fixture.mjs";
import { changeUnit, publishRun, withPlan } from "./publishable-unit-fixture.mjs";

const dirWith = (files) => {
  const dir = mkdtempSync(join(tmpdir(), "pb-ready-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
};

// ---------- the setup pb derives ----------

test("a lock file below the root derives its install in its own folder, and the build of the packages its tests import", () => {
  const dir = dirWith({ "app/pnpm-lock.yaml": "", "app/package.json": JSON.stringify({ scripts: { "build:packages": "pnpm -r build" } }) });

  assert.deepEqual(derivedSetup(dir), ["pnpm --dir app install --frozen-lockfile", "pnpm --dir app run build:packages"]);
});

test("a workspace root's build script is derived, a plain package's build is not", () => {
  const workspace = dirWith({ "app/pnpm-lock.yaml": "", "app/pnpm-workspace.yaml": "packages: ['packages/*']\n", "app/package.json": JSON.stringify({ scripts: { build: "pnpm -r build" } }) });
  const plain = dirWith({ "app/pnpm-lock.yaml": "", "app/package.json": JSON.stringify({ scripts: { build: "vite build" } }) });

  assert.deepEqual(derivedSetup(workspace), ["pnpm --dir app install --frozen-lockfile", "pnpm --dir app run build"]);
  assert.deepEqual(derivedSetup(plain), ["pnpm --dir app install --frozen-lockfile"]);
});

test("a lock file at the root derives the install it always did; one in node_modules or deeper than two folders is not looked at", () => {
  assert.deepEqual(derivedSetup(dirWith({ "package-lock.json": "{}" })), ["npm ci"]);
  assert.deepEqual(derivedSetup(dirWith({ "node_modules/x/pnpm-lock.yaml": "", "a/b/c/yarn.lock": "" })), []);
  assert.deepEqual(derivedSetup(dirWith({ "web/yarn.lock": "" })), ["yarn --cwd web install --frozen-lockfile"]);
});

test("a nested lock file whose packages are not installed is a problem pb proposes the derived setup for", () => {
  const dir = dirWith({ "app/pnpm-lock.yaml": "" });

  const problem = readyProblem(dir, {});

  assert.match(problem.error, /app\/node_modules is missing/);
  assert.deepEqual(problem.setup, ["pnpm --dir app install --frozen-lockfile"]);
});

// ---------- when a move of HEAD reruns the setup ----------

const stamp = { head: "h1", tree: "t1", deps: "d1" };

test("a move of HEAD reruns the setup when the lock files, the manifests or the tree differ, and only records the stamp otherwise", () => {
  assert.equal(readyMove({ prev: null, now: stamp, linear: false }), "stamp", "with no stamp yet, the state stands as the first one");
  assert.equal(readyMove({ prev: stamp, now: { ...stamp }, linear: false }), null, "HEAD did not move");
  assert.equal(readyMove({ prev: stamp, now: { head: "h2", tree: "t2", deps: "d1" }, linear: false }), "setup", "another branch's tree");
  assert.equal(readyMove({ prev: stamp, now: { head: "h2", tree: "t1", deps: "d1" }, linear: false }), "stamp", "the same tree under another commit");
  assert.equal(readyMove({ prev: stamp, now: { head: "h2", tree: "t2", deps: "d1" }, linear: true }), "stamp", "commits made on top of the ready tree");
  assert.equal(readyMove({ prev: stamp, now: { head: "h2", tree: "t2", deps: "d2" }, linear: true }), "setup", "a commit that changed a dependency");
  assert.equal(readyMove({ prev: { ...stamp, branch: "feat/a" }, now: { ...stamp, branch: "feat/b" }, linear: false }), "stamp", "a new branch on the same commit only moves the stamp");
});

test("the stamp stays in the root's run/ when a unit is parked: it is the checkout's, not the unit's", () => {
  assert.equal(staysInRun(READY_FILE), true);
});

const readyRecord = (repo) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", READY_FILE), "utf8"));
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const logLines = (log) => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
// A setup command that leaves one line in a log outside the repo each time it runs.
const loggingSetup = (log) => `node -e "require('fs').appendFileSync('${log}','ran\\n')"`;

const configText = (extra) => JSON.stringify({ source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake", ...extra });
const writeConfig = (repo, extra) => writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), configText(extra));

test("pb unit merge, a pb command that moves HEAD to another tree, reruns the setup; a command that does not move it does not", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  const log = join(repo.dir, "..", `setup-${Date.now()}.log`);
  writeConfig(repo, { setup_commands: [loggingSetup(log)] });
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "ready").code, 0);
  assert.equal(logLines(log).length, 1, "pb unit open ran the setup");
  assert.equal(readyRecord(repo).head, git(repo, "rev-parse", "HEAD"), "and recorded the stamp of the state it made ready");
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  git(repo, "add", "fake.mjs");
  git(repo, "commit", "-q", "-m", "runner");
  const branch = git(repo, "rev-parse", "--abbrev-ref", "HEAD");
  git(repo, "checkout", "-q", "-b", "other", "main");
  writeFileSync(join(repo.dir, "package.json"), JSON.stringify({ dependencies: { "@x/y": "1.0.0" } }));
  git(repo, "add", "package.json");
  git(repo, "commit", "-q", "-m", "add a dependency");
  git(repo, "push", "-q", "origin", "other");
  git(repo, "checkout", "-q", branch);
  git(repo, "branch", "-q", "-D", "other");

  const status = pb(repo, "unit", "status");
  assert.equal(status.code, 0, `${status.stderr}${status.stdout}`);
  assert.equal(logLines(log).length, 1, "a command that moves no HEAD runs no setup");
  const merged = pb(repo, "unit", "merge", "other");

  assert.equal(merged.code, 0, `${merged.stderr}${merged.stdout}`);
  assert.equal(logLines(log).length, 2, "the merge brought a new dependency: the setup ran again");
  assert.equal(readyRecord(repo).head, git(repo, "rev-parse", "HEAD"));
  assert.equal(readyRecord(repo).setupHead, git(repo, "rev-parse", "HEAD"));
});

// Live: a base move ran the install and the package build, but not the stack the project declares for its full tier, so
// the tests that needed the moved base's stack ran against the old one. What pb runs after a move is the declared setup, whole.
test("a base move runs the project's whole declared setup: setup_commands and each runner's full_setup_commands", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  const [setupLog, stackLog] = ["setup", "stack"].map((name) => join(repo.dir, "..", `${name}-${Date.now()}.log`));
  const config = JSON.parse(configText({ setup_commands: [loggingSetup(setupLog)] }));
  config.runners.fake.full_setup_commands = [loggingSetup(stackLog)];
  writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), JSON.stringify(config));
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "orders").code, 0);
  writeFileSync(join(repo.dir, "orders.txt"), "orders\n");
  git(repo, "add", "orders.txt");
  git(repo, "commit", "-q", "-m", "orders");
  const unitFile = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  writeFileSync(unitFile, JSON.stringify({ ...JSON.parse(readFileSync(unitFile, "utf8")), commits: [git(repo, "rev-parse", "HEAD")] }));
  pushFromSecondClone(repo, "widget.txt");

  const moved = pb(repo, "unit", "rebase");

  assert.equal(moved.code, 0, `${moved.stderr}${moved.stdout}`);
  assert.deepEqual([logLines(setupLog).length, logLines(stackLog).length], [2, 1], "the base move ran setup_commands and the full setup once each");
});

test("with no setup_commands, a move of HEAD runs the install derived from a nested lock file, and applies it as setup_commands", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  writeConfig(repo, {});
  mkdirSync(join(repo.dir, "app", "node_modules"), { recursive: true });
  writeFileSync(join(repo.dir, "app", "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  ignorePlan(repo.dir, "node_modules/");
  git(repo, "add", "app/pnpm-lock.yaml");
  git(repo, "commit", "-q", "-m", "lock");
  git(repo, "push", "-q", "origin", "main");
  const bin = join(repo.dir, "..", `bin-${Date.now()}`);
  const log = join(bin, "pnpm.log");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "pnpm"), `#!/bin/sh\necho "$@" >> ${log}\n`, { mode: 0o755 });
  const withPnpm = (...args) => pbWithEnv(repo, { PATH: `${bin}:${process.env.PATH}` }, ...args);
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", READY_FILE), JSON.stringify({ head: "0".repeat(40), tree: "0".repeat(40), deps: "older" }));

  const opened = withPnpm("unit", "open", "--type", "feat", "--slug", "ready");

  assert.equal(opened.code, 0, `${opened.stderr}${opened.stdout}`);
  assert.deepEqual(logLines(log), ["--dir app install --frozen-lockfile"], "the checkout held another state: pb installed again");
  const { proposals } = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "proposals.json"), "utf8"));
  assert.deepEqual(proposals.map(({ key, new: value }) => ({ key, value })), [{ key: "setup_commands", value: ["pnpm --dir app install --frozen-lockfile"] }]);
});

// ---------- a stale install looks like a red suite ----------

// The runner fails as a stale install does until the setup has made the marker; the setup counts its runs in setup.log.
const RESOLVING = "import { existsSync } from 'node:fs';\nif (!existsSync('ready.marker')) { console.error(\"Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@x/y' imported from /repo/app/dist/index.js\"); process.exit(1); }\n";
const MARKING = `node -e "const fs=require('fs');fs.writeFileSync('ready.marker','');fs.appendFileSync('setup.log','ran\\n')"`;

function staleInstallRepo() {
  const text = configText({ setup_commands: [MARKING] });
  const repo = makeRepo({ ledger: { configHash: createHash("sha256").update(text).digest("hex") } });
  writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), text);
  ignorePlan(repo.dir, "ready.marker");
  ignorePlan(repo.dir, "setup.log");
  mkdirSync(join(repo.dir, "tests"), { recursive: true });
  writeFileSync(join(repo.dir, "fake.mjs"), RESOLVING);
  writeFileSync(join(repo.dir, "tests", "a.mjs"), "");
  git(repo, "add", "fake.mjs", "tests/a.mjs");
  git(repo, "commit", "-q", "-m", "tests");
  return repo;
}

test("a full suite red on a resolution error, with no setup since HEAD last moved, reruns the setup once and runs again", () => {
  const repo = staleInstallRepo();

  const result = pb(repo, "test", "--full");

  assert.equal(result.code, 0, `${result.stderr}${result.stdout}`);
  const out = JSON.parse(result.stdout);
  assert.equal(out.passed, true, result.stdout);
  assert.equal(out.reinstalled.at, git(repo, "rev-parse", "HEAD"), "the record says pb reran the setup, and at which HEAD");
  assert.equal(logLines(join(repo.dir, "setup.log")).length, 1);
});

test("a resolution error after the setup already ran at this HEAD stands: no second setup, the red is the code's", () => {
  const repo = staleInstallRepo();
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", READY_FILE), JSON.stringify({ head: git(repo, "rev-parse", "HEAD"), tree: "t", deps: "d", setupHead: git(repo, "rev-parse", "HEAD"), setupAt: new Date().toISOString(), setups: 1 }));

  const out = JSON.parse(pb(repo, "test", "--full").stdout);

  assert.equal(out.passed, false);
  assert.equal(out.reinstalled, undefined);
  assert.equal(logLines(join(repo.dir, "setup.log")).length, 0);
});

test("the words of a resolution error are told apart from a failing assertion", () => {
  for (const text of ["Error: Cannot find package '@x/y' imported from /r/dist/a.js", "Error: Cannot find module './gen/schema.js'", "code: 'ERR_MODULE_NOT_FOUND'"]) assert.equal(isResolutionError(text), true, text);
  assert.equal(isResolutionError("AssertionError: expected 1 to equal 2"), false);
});

test("a setup pb reran counts as a change to what feeds a stage, so the rerun after it is never futile", () => {
  const repo = staleInstallRepo();
  const before = readStageInputs(repo.dir, "task");
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", READY_FILE), JSON.stringify({ head: "h", tree: "t", deps: "d", setupHead: "h", setupAt: new Date().toISOString(), setups: 1 }));

  assert.notEqual(readStageInputs(repo.dir, "task").env, before.env);
});

// ---------- a unit parked on a stale install ----------

const resolutionStop = { code: "tests-red", reason: "tests-red: the tests were not green", seq: 3, output: "runner fake failed with exit code 1. Its output:\nError [ERR_MODULE_NOT_FOUND]: Cannot find package '@x/y' imported from /r/dist/a.js" };
const HEAD = "2222222222222222222222222222222222222222";

test("a unit parked on a resolution error is stale once the setup ran after it was parked, even at the same HEAD", () => {
  const judged = staleStop({ held: resolutionStop, stopHead: HEAD, head: HEAD, suites: [], ready: { setupAt: "2026-12-20T10:00:00.000Z" }, stoppedAt: "2026-12-20T09:00:00.000Z" });

  assert.equal(judged.stale, true);
  assert.match(judged.proof, /setup/);
});

test("it still holds when the setup ran before the stop, and a red that is no resolution error is not judged by the setup", () => {
  assert.equal(staleStop({ held: resolutionStop, stopHead: HEAD, head: HEAD, suites: [], ready: { setupAt: "2026-12-20T08:00:00.000Z" }, stoppedAt: "2026-12-20T09:00:00.000Z" }).stale, false);
  const assertion = { ...resolutionStop, output: "AssertionError: expected 1 to equal 2" };
  assert.equal(staleStop({ held: assertion, stopHead: HEAD, head: HEAD, suites: [], ready: { setupAt: "2026-12-20T10:00:00.000Z" }, stoppedAt: "2026-12-20T09:00:00.000Z" }).stale, false);
});

// ---------- pb unit switch, the live move ----------

const PLAN_PATH = ".pairingbuddy/plan.md";
const twoUnitPlan = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
  "#### PR: Import", "", "- [ ] **Task B**", "", "  Add the import.", "",
].join("\n");

const json = (result) => {
  assert.equal(result.code, 0, `${result.stderr}${result.stdout}`);
  return JSON.parse(result.stdout);
};

test("pb unit switch to a parked unit's branch reruns the setup there, from a nested lock file when no setup_commands are set", () => {
  const { repo } = publishRun({ approve: false });
  withPlan(repo, twoUnitPlan);
  changeUnit(repo, { type: "chore" });
  assert.equal(evalGate(repo).result, "needs-human");
  const exportId = json(pb(repo, "unit", "park")).parked;
  json(pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH));
  writeFileSync(join(repo.dir, "import.txt"), "import\n");
  git(repo, "add", "import.txt");
  git(repo, "commit", "-q", "-m", "feat: import");
  assert.equal(pb(repo, "human", "parked", exportId, "publish").code, 0);
  ignorePlan(repo.dir, "app/");
  mkdirSync(join(repo.dir, "app", "node_modules"), { recursive: true });
  writeFileSync(join(repo.dir, "app", "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  const bin = join(repo.dir, "..", `bin-switch-${Date.now()}`);
  const log = join(bin, "pnpm.log");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "pnpm"), `#!/bin/sh\necho "$@" >> ${log}\n`, { mode: 0o755 });

  const switched = json(pbWithEnv(repo, { PATH: `${bin}:${process.env.PATH}` }, "unit", "switch", exportId));

  assert.deepEqual(logLines(log), ["--dir app install --frozen-lockfile"], "the checkout moved to another unit's tree: pb installed again");
  assert.deepEqual(switched.setupRerun.ran, ["pnpm --dir app install --frozen-lockfile"]);
  assert.equal(readyRecord(repo).setupHead, git(repo, "rev-parse", "HEAD"));
});
