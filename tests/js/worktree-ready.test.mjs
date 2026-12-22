// Scenario: a run never starts in a checkout where its tests cannot start (live: a unit opened in a fresh worktree with
// no installed packages, so the first step's runner did not exist and the step came back empty; the session installed
// the packages, and pb then refused the rerun as futile, since installed packages counted as no change). pb unit open
// runs the project's setup_commands, then checks every runner's program resolves; a checkout that still cannot start
// opens no unit and says the exact error. And what git ignores (installed packages, builds) feeds a stage, so a rerun
// after the environment changed is never futile.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { env, ignorePlan, makeRepo, pb, pbWithEnv } from "./cli-repo-fixture.mjs";
import { futileRerun } from "../../shared-node/futile-rerun.mjs";
import { readStageInputs } from "../../shared-node/stage-inputs.mjs";

const RUNNER = "node_modules/.bin/fake-runner";
// A stub install: it writes the runner the test command names, as a package install would.
const STUB_SETUP = `node -e "const fs=require('fs');fs.mkdirSync('node_modules/.bin',{recursive:true});fs.writeFileSync('${RUNNER}','#!/bin/sh\\nexit 0\\n',{mode:0o755})"`;

// A repo with a bare origin whose main holds `files`, its test runner the program a package install would bring, and
// node_modules/ ignored by git, as in a fresh worktree of a JS project.
function freshCheckout(config = {}, files = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  const git = (...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
  ignorePlan(repo.dir, "node_modules/");
  for (const [name, text] of Object.entries(files)) writeFileSync(join(repo.dir, name), text);
  if (Object.keys(files).length > 0) {
    git("add", ...Object.keys(files));
    git("commit", "-q", "-m", "project files");
    git("push", "-q", "origin", "main");
  }
  const testConfig = { source_directory: ".", runners: { unit: { name: "unit", command: RUNNER, test_directory: "tests", file_pattern: "*.test.mjs", run_args: [] } }, default_runner: "unit", ...config };
  writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), JSON.stringify(testConfig));
  return repo;
}

const unitOpened = (repo) => existsSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"));

test("a fresh checkout is made ready at pb unit open: the setup commands run, then the runner resolves and the unit opens", () => {
  const repo = freshCheckout({ setup_commands: [STUB_SETUP] });

  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "ready");

  assert.equal(opened.code, 0, `${opened.stderr}${opened.stdout}`);
  assert.ok(existsSync(join(repo.dir, RUNNER)), "the setup command ran in the unit's checkout");
  assert.ok(unitOpened(repo));
});

test("a checkout whose runner cannot start opens no unit: the refusal says the exact error, and a rerun adopts the branch", () => {
  const repo = freshCheckout();

  const refused = pb(repo, "unit", "open", "--type", "feat", "--slug", "ready");

  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, new RegExp(`${RUNNER.replaceAll(".", "\\.")} is not found`));
  assert.match(refused.stderr, /Ask the human/);
  assert.ok(!unitOpened(repo), "no unit opens on a checkout its tests cannot start in");
  mkdirSync(join(repo.dir, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(repo.dir, RUNNER), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const again = pb(repo, "unit", "open", "--type", "feat", "--slug", "ready");
  assert.equal(again.code, 0, `${again.stderr}${again.stdout}`);
});

const UNIT_RUNNER = { runners: { unit: { name: "unit", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.test.mjs", run_args: [] } } };

// pb runs its own commands: the install it detected is run by pb, never handed to the human to type.
test("with no setup_commands and a lock file but no installed packages, pb runs the install itself, and the unit opens with it proposed", () => {
  const repo = freshCheckout(UNIT_RUNNER, { "package-lock.json": "{}\n" });
  const bin = join(repo.dir, "..", `bin-${Date.now()}`);
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "npm"), "#!/bin/sh\nmkdir -p node_modules\n", { mode: 0o755 });

  const opened = pbWithEnv(repo, { PATH: `${bin}:${process.env.PATH}` }, "unit", "open", "--type", "feat", "--slug", "ready");

  assert.equal(opened.code, 0, `${opened.stderr}${opened.stdout}`);
  const proposals = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8")).questions.filter(({ kind }) => kind === "proposal");
  assert.deepEqual(proposals.map(({ key, new: value, status }) => ({ key, value, status })), [{ key: "setup_commands", value: ["npm ci"], status: "pending" }]);
});

test("an install pb ran that does not make the checkout ready opens no unit, and asks with the exact error", () => {
  const repo = freshCheckout(UNIT_RUNNER, { "package-lock.json": "{}\n" });
  const bin = join(repo.dir, "..", `bin-${Date.now()}-fail`);
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "npm"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });

  const refused = pbWithEnv(repo, { PATH: `${bin}:${process.env.PATH}` }, "unit", "open", "--type", "feat", "--slug", "ready");

  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, /node_modules is missing/);
  assert.match(refused.stderr, /pb's own npm ci did not make it ready/);
  assert.ok(!unitOpened(repo));
});

test("a setup command that fails opens no unit, and the refusal carries its own error", () => {
  const repo = freshCheckout({ setup_commands: [`node -e "console.error('registry unreachable');process.exit(3)"`] });

  const refused = pb(repo, "unit", "open", "--type", "feat", "--slug", "ready");

  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, /registry unreachable/);
  assert.ok(!unitOpened(repo));
});

test("a rerun after the environment changed (packages installed, nothing tracked moved) is never judged futile", () => {
  const repo = freshCheckout();
  const before = readStageInputs(repo.dir, "task");
  mkdirSync(join(repo.dir, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(repo.dir, RUNNER), "#!/bin/sh\nexit 0\n");

  const after = readStageInputs(repo.dir, "task");

  assert.equal(after.tree, before.tree, "git's own view of the tree did not move");
  assert.equal(futileRerun({ stopRecord: { code: "tests-red", why: "runner not found" }, startedWith: before, now: after }).futile, false);
  assert.equal(futileRerun({ stopRecord: { code: "tests-red" }, startedWith: after, now: readStageInputs(repo.dir, "task") }).futile, true, "the same environment again is futile");
});
