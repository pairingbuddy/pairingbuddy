// Scenario: a final check that starts the project's local docker compose stack was not run, since the developer's own dev
// stack runs under the same compose project name: started from pb's worktree, compose would have recreated the
// developer's containers. pb runs setup_commands and full_setup_commands in a worktree under a compose project name of
// that worktree's own (stable, valid for compose), unless test-config.json's setup_env sets one, so pb's stacks never
// touch the developer's. setup_env is also how a config shifts host ports; a port another stack holds is named plainly.
// What pb starts, pb stops: live, the full suite's stack stayed up under pb's project and held the host ports, so every final
// check that brings the stack up failed. pb takes its own project down by name once the step that needed it is done, and
// every command pb runs in the worktree (tests, lint, final checks) runs under that same project name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { composeProjectName } from "../../shared-node/compose-project.mjs";
import { runSetup, stopOwnStack } from "../../shared-node/ready.mjs";
import { runPlan } from "../../shared-node/test-run.mjs";

// Compose's rule for a project name: lowercase letters, digits, dashes and underscores, first a letter or a digit.
const VALID_COMPOSE_NAME = /^[a-z0-9][a-z0-9_-]*$/;

// A linked worktree's top, as git leaves it: a .git file naming <repo>/.git/worktrees/<name>.
function linkedWorktree(name) {
  const dir = join(mkdtempSync(join(tmpdir(), "pb-compose-")), name);
  mkdirSync(dir);
  writeFileSync(join(dir, ".git"), `gitdir: /somewhere/repo/.git/worktrees/${name}\n`);
  return dir;
}

function mainCheckout() {
  const dir = mkdtempSync(join(tmpdir(), "pb-compose-main-"));
  mkdirSync(join(dir, ".git"));
  return dir;
}

// A setup command that writes the variable it sees to seen.txt, "unset" when it has none.
const recordVar = (name) => `node -e "require('fs').writeFileSync('seen.txt',process.env.${name}??'unset')"`;
const seen = (dir) => readFileSync(join(dir, "seen.txt"), "utf8");

test("a linked worktree has a compose project name of its own: valid for compose, and the same each time", () => {
  const dir = linkedWorktree("Feature_Branch.2");

  const name = composeProjectName(dir);

  assert.match(name, VALID_COMPOSE_NAME);
  assert.equal(composeProjectName(dir), name);
});

test("two worktrees of the same name in different places get different compose project names", () => {
  assert.notEqual(composeProjectName(linkedWorktree("same")), composeProjectName(linkedWorktree("same")));
});

test("a folder below a worktree's top takes the worktree's name", () => {
  const dir = linkedWorktree("nested");
  mkdirSync(join(dir, "app"));

  assert.equal(composeProjectName(join(dir, "app")), composeProjectName(dir));
});

test("the developer's own checkout has no compose project name from pb", () => {
  assert.equal(composeProjectName(mainCheckout()), null);
});

test("setup commands in a worktree run under its compose project name, in place of the one the shell had", () => {
  const dir = linkedWorktree("wt");

  const failed = runSetup(dir, { setup_commands: [recordVar("COMPOSE_PROJECT_NAME")] }, { ...process.env, COMPOSE_PROJECT_NAME: "devstack" });

  assert.equal(failed, null);
  assert.equal(seen(dir), composeProjectName(dir));
});

test("a compose project name the config's setup_env sets is the one the setup commands run under", () => {
  const dir = linkedWorktree("wt");

  runSetup(dir, { setup_commands: [recordVar("COMPOSE_PROJECT_NAME")], setup_env: { COMPOSE_PROJECT_NAME: "chosen" } });

  assert.equal(seen(dir), "chosen");
});

test("setup_env's other variables reach the setup commands, so a config can shift a host port", () => {
  const dir = linkedWorktree("wt");

  runSetup(dir, { setup_commands: [recordVar("DB_PORT")], setup_env: { DB_PORT: "15432" } });

  assert.equal(seen(dir), "15432");
});

test("in the developer's own checkout the setup commands keep the compose project name the shell had", () => {
  const dir = mainCheckout();

  runSetup(dir, { setup_commands: [recordVar("COMPOSE_PROJECT_NAME")] }, { ...process.env, COMPOSE_PROJECT_NAME: "devstack" });

  assert.equal(seen(dir), "devstack");
});

test("a host port another stack holds is named plainly, with the project pb ran under and how to shift the port", () => {
  const dir = linkedWorktree("wt");
  const clash = `node -e "console.error('Error response from daemon: Bind for 0.0.0.0:5432 failed: port is already allocated');process.exit(1)"`;

  const failed = runSetup(dir, { setup_commands: [clash] });

  assert.match(failed.error, /host port 5432 is already in use/);
  assert.match(failed.error, new RegExp(`compose project ${composeProjectName(dir)}`));
  assert.match(failed.error, /setup_env/);
  assert.match(failed.error, /port is already allocated/, "compose's own words stay in the error");
});

test("an address already in use with no port pb can read is still named as a port clash", () => {
  const dir = linkedWorktree("wt");

  const failed = runSetup(dir, { setup_commands: [`node -e "console.error('bind: address already in use');process.exit(1)"`] });

  assert.match(failed.error, /a host port is already in use/);
});

test("a setup command that fails for another reason keeps its plain error", () => {
  const dir = linkedWorktree("wt");

  const failed = runSetup(dir, { setup_commands: [`node -e "console.error('no such service');process.exit(1)"`] });

  assert.doesNotMatch(failed.error, /port/);
  assert.match(failed.error, /no such service/);
});

// A docker on PATH that writes the words it was given to docker.txt in its cwd, and exits with the given code.
function fakeDocker(exit = 0, said = "") {
  const bin = mkdtempSync(join(tmpdir(), "pb-fake-docker-"));
  writeFileSync(join(bin, "docker"), `#!/bin/sh\necho "$@" >> docker.txt\necho "${said}" >&2\nexit ${exit}\n`);
  chmodSync(join(bin, "docker"), 0o755);
  return { ...process.env, PATH: `${bin}:${process.env.PATH}` };
}
const dockerSaw = (dir) => (existsSync(join(dir, "docker.txt")) ? readFileSync(join(dir, "docker.txt"), "utf8").trim().split("\n") : []);

test("pb takes down the compose project it named for a worktree, by name, with no compose file", () => {
  const dir = linkedWorktree("wt");

  const failed = stopOwnStack(dir, fakeDocker());

  assert.equal(failed, null);
  assert.deepEqual(dockerSaw(dir), [`compose -p ${composeProjectName(dir)} down`]);
});

test("in the developer's own checkout pb takes no compose project down", () => {
  const dir = mainCheckout();

  const failed = stopOwnStack(dir, fakeDocker());

  assert.equal(failed, null);
  assert.deepEqual(dockerSaw(dir), []);
});

test("a down that fails comes back as an error with compose's own words, never thrown", () => {
  const dir = linkedWorktree("wt");

  const failed = stopOwnStack(dir, fakeDocker(1, "Cannot connect to the Docker daemon"));

  assert.match(failed.error, new RegExp(`docker compose -p ${composeProjectName(dir)} down`));
  assert.match(failed.error, /Cannot connect to the Docker daemon/);
});

const recordVarPlan = (name, env) => ({ runner: "fake", argv: [process.execPath, "-e", `require('fs').writeFileSync('seen.txt',process.env.${name}??'unset')`], timeoutMs: 10_000, env });

test("a test or lint command pb runs in a worktree runs under the compose project pb named for it", async () => {
  const dir = linkedWorktree("wt");

  await runPlan(recordVarPlan("COMPOSE_PROJECT_NAME"), dir);

  assert.equal(seen(dir), composeProjectName(dir));
});

test("a compose project name a runner's full_env sets is the one its tests run under", async () => {
  const dir = linkedWorktree("wt");

  await runPlan(recordVarPlan("COMPOSE_PROJECT_NAME", { COMPOSE_PROJECT_NAME: "chosen" }), dir);

  assert.equal(seen(dir), "chosen");
});
