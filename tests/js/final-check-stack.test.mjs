// A final check runs against the stack the project declares, never a subset pb picked. Live: a final check ran a test tier
// that connects through a pooler in front of the database; pb's stack had the database up but not the pooler, the tier
// failed on a refused connection, and the check recorded a fail that said nothing about the code. pb now starts what the
// runners' full_setup_commands declare, as they stand, before it runs the checks (else the compose file's stack, whole,
// under pb's own project name), stops what it started after, and a refused connection to a local port is the machine's:
// not run, by the one classifier a missing program goes through.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { machineLacks } from "../../shared-node/env-guard.mjs";
import { startOwnStack } from "../../shared-node/ready.mjs";
import { pbWithEnv } from "./cli-repo-fixture.mjs";
import { git, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, publishRun, withPlan } from "./publishable-unit-fixture.mjs";

const PLAN = ["# Plan", "", "## Tasks", "", "### Tracer 1: Orders", "", "#### PR: Orders", "", "- [x] **Task A**", "", "  Add the orders tier.", ""].join("\n");
const COMPOSE = ["services:", "  db:", "    image: widget-db", "  pool:", "    image: widget-pool", "    depends_on: [db]", ""].join("\n");

// A docker on PATH: `compose up` marks started the services it names, or every service compose.yaml defines when it names
// none, in started.txt; every call is kept in docker.txt.
function fakeDocker() {
  const bin = mkdtempSync(join(tmpdir(), "pb-fake-docker-"));
  const script = [
    "#!/bin/sh",
    'echo "$@" >> docker.txt',
    '[ "$2" = up ] || exit 0',
    "shift 4",
    'if [ $# -eq 0 ]; then sed -n "s/^  \\([a-z]*\\):$/\\1/p" compose.yaml >> started.txt; else for s in "$@"; do echo "$s" >> started.txt; done; fi',
  ].join("\n");
  writeFileSync(join(bin, "docker"), `${script}\n`);
  chmodSync(join(bin, "docker"), 0o755);
  return { PATH: `${bin}${delimiter}${process.env.PATH}` };
}

// A linked worktree's top, as git leaves it: a .git file naming <repo>/.git/worktrees/<name>.
function linkedWorktree(name) {
  const dir = join(mkdtempSync(join(tmpdir(), "pb-orders-")), name);
  mkdirSync(dir);
  writeFileSync(join(dir, ".git"), `gitdir: /somewhere/repo/.git/worktrees/${name}\n`);
  return dir;
}

function ordersUnit({ runner = {}, ...top } = {}) {
  const { repo } = publishRun();
  withPlan(repo, PLAN);
  writeFileSync(join(repo.dir, "compose.yaml"), COMPOSE);
  git(repo, "add", "compose.yaml");
  git(repo, "commit", "-q", "-m", "chore: orders stack");
  const configPath = join(repo.dir, ".pairingbuddy", "test-config.json");
  const current = JSON.parse(readFileSync(configPath, "utf8"));
  writeFileSync(configPath, JSON.stringify({ ...current, ...top, runners: Object.fromEntries(Object.entries(current.runners).map(([id, declared]) => [id, { ...declared, ...runner }])) }));
  return repo;
}

const withChecks = (repo, finalChecks) => changeUnit(repo, { tasks: readUnitRecord(repo).tasks.map((record) => ({ ...record, finalChecks })) });
const finalCheckRun = (repo, env = fakeDocker()) => {
  const result = pbWithEnv(repo, env, "final-check", "run");
  assert.equal(result.code, 0, `${result.stderr}${result.stdout}`);
  return JSON.parse(result.stdout).ran;
};
const POOL_UP = { id: "orders-tier", description: "The orders tier passes against the stack", command: "grep -qx pool started.txt && grep -qx db started.txt" };

test("with no full setup declared, pb's own stack is the compose file's, whole: db and pool, under pb's project name", () => {
  const dir = linkedWorktree("orders");
  writeFileSync(join(dir, "compose.yaml"), COMPOSE);

  assert.equal(startOwnStack(dir, {}, { ...process.env, ...fakeDocker() }), null);

  assert.deepEqual(readFileSync(join(dir, "docker.txt"), "utf8").trim().split("\n"), ["compose up -d --wait"], "pb names no service of its own");
  assert.deepEqual(readFileSync(join(dir, "started.txt"), "utf8").trim().split("\n"), ["db", "pool"]);
});

test("pb starts no stack of its own with no compose file, or in the developer's own checkout", () => {
  const bare = linkedWorktree("orders");
  const own = mkdtempSync(join(tmpdir(), "pb-own-"));
  mkdirSync(join(own, ".git"));
  writeFileSync(join(own, "compose.yaml"), COMPOSE);

  for (const dir of [bare, own]) {
    assert.equal(startOwnStack(dir, {}, { ...process.env, ...fakeDocker() }), null);
    assert.equal(existsSync(join(dir, "docker.txt")), false);
  }
});

test("a final check runs after the full setup the runners declare, as it stands", () => {
  const repo = ordersUnit({ runner: { full_setup_commands: ["docker compose up -d --wait db pool"] } });
  withChecks(repo, [POOL_UP]);

  const ran = finalCheckRun(repo);

  assert.deepEqual(ran.map(({ result }) => result), ["pass"], JSON.stringify(ran));
});

test("a final check that fails on a refused connection to a local port is not run, the machine's, not a fail", () => {
  const repo = ordersUnit();
  withChecks(repo, [{ id: "orders-tier", description: "The orders tier passes", command: `node -e "console.error('Error: connect ECONNREFUSED 127.0.0.1:6432');process.exit(1)"` }]);

  const [ran] = finalCheckRun(repo);

  assert.equal(ran.result, "not run");
  assert.match(ran.note, /the machine's.*127\.0\.0\.1:6432/);
  assert.equal(readUnitRecord(repo).questions?.length ?? 0, 0, "no doubt about the code");
});

test("the machine lacks a local port that refused a connection, as it lacks a program not on PATH; a remote host is not the machine's", () => {
  const none = () => false;

  assert.deepEqual(machineLacks("connect ECONNREFUSED 127.0.0.1:6432\nconnect ECONNREFUSED ::1:6432", none), ["127.0.0.1:6432", "::1:6432"]);
  assert.deepEqual(machineLacks("Error: connect ECONNREFUSED localhost:5432", none), ["localhost:5432"]);
  assert.deepEqual(machineLacks("Error: connect ECONNREFUSED 10.0.4.2:5432", none), []);
  assert.deepEqual(machineLacks("Error: spawn widgetctl ENOENT", none), ["widgetctl"]);
});
