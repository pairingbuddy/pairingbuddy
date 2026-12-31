// Progress is guaranteed in one place (ARCHITECTURE.md, Progress rules). pb's step is a function of the run's inputs and
// of pb's build, so the step and its inputs are fingerprinted as one: HEAD, the branch, the tree, the base's tip, the
// unit (its answers), the run's records, the human's guidance, the config and pb's build. The loop guard counts a step
// told again on that fingerprint, and a kept refusal stands while it holds: one fingerprint for both, so a repeat and a
// refusal are judged on the same inputs, and any input that moves lets the step be tried again.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parkInputs, stateFingerprint } from "../../shared-node/auto-loop.mjs";

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function repo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-progress-guard-")));
  dirs.push(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "a\n");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  git("add", ".");
  git("-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
  git("branch", "base-branch");
  mkdirSync(join(dir, ".pairingbuddy", "run", "task"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "U1", base: "base-branch", baseSha: "x", questions: [] }));
  const commitOnBase = () => {
    git("checkout", "-q", "base-branch");
    writeFileSync(join(dir, "b.txt"), "b\n");
    git("add", "b.txt");
    git("-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "base moves");
    git("checkout", "-q", "main");
  };
  return { dir, commitOnBase };
}

const withBuild = (build, fn) => {
  const was = process.env.PB_BUILD;
  process.env.PB_BUILD = build;
  try {
    return fn();
  } finally {
    if (was === undefined) delete process.env.PB_BUILD;
    else process.env.PB_BUILD = was;
  }
};

test("the human's guidance is an input: new guidance lets the same step be tried again", () => {
  const { dir } = repo();
  const before = stateFingerprint(dir);

  writeFileSync(join(dir, ".pairingbuddy", "human-guidance.json"), JSON.stringify({ entries: [{ text: "use the other port" }] }));

  assert.notEqual(stateFingerprint(dir), before);
});

test("pb's build is an input: a new pb build lets the same step be tried again", () => {
  const { dir } = repo();

  assert.notEqual(withBuild("build-a", () => stateFingerprint(dir)), withBuild("build-b", () => stateFingerprint(dir)));
});

test("the base's tip is an input: a base that moved lets the same step be tried again", () => {
  const { dir, commitOnBase } = repo();
  const before = stateFingerprint(dir);

  commitOnBase();

  assert.notEqual(stateFingerprint(dir), before);
});

// pb's own skip is a park (Progress rules 3 and 4): it keeps the inputs that could have stopped the unit's work, pb's build,
// the config, the guidance and the tips of the unit's refs, and the task is owed again once any of them moves.
test("a park's inputs stay while nothing moves, and move with the build, the guidance or a ref's tip", () => {
  const { dir, commitOnBase } = repo();
  const now = () => withBuild("build-a", () => parkInputs(dir, ["main", "base-branch"]));
  const before = now();

  assert.equal(now(), before, "nothing moved, so the task stays set aside: no loop");
  assert.notEqual(withBuild("build-b", () => parkInputs(dir, ["main", "base-branch"])), before);
  commitOnBase();
  assert.notEqual(now(), before, "the base moved");
  const moved = now();
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), JSON.stringify({ runners: {} }));
  assert.notEqual(now(), moved, "the config moved");
});
