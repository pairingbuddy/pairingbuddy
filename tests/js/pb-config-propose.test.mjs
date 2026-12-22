// pb config propose: during a run the session cannot edit test-config.json or git-config.json. It proposes the change
// instead; pb checks it and keeps it pending, and only the human's typed pb human config apply writes it.
import { isKnownConfig } from "../../shared-node/config-known.mjs";
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { updateLedger } from "../../shared-node/ledger.mjs";
import { loadGitConfig } from "../../shared-node/gitconf.mjs";
import { readTestConfig, validatedConfigHash } from "../../shared-node/test-run.mjs";

import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { spawnSync } from "./pb-in-process.mjs";

const CLI = fileURLToPath(new URL("../../cli/pb.mjs", import.meta.url));

const gitConfigPath = (repo) => join(repo.dir, ".pairingbuddy", "git-config.json");
const gitConfigText = (repo) => readFileSync(gitConfigPath(repo), "utf8");
const hashOf = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

test("records a pending change with its old and new value, and writes nothing", () => {
  const repo = makeRepo({ configGlobs: [] });
  const before = gitConfigText(repo);

  const { code, stdout, stderr } = pb(repo, "config", "propose", "git-config.json", "pr.title_template", "KEY-1 {summary}", "--reason", "the team puts the ticket key first");

  assert.equal(code, 0, stderr);
  const { proposal } = JSON.parse(stdout);
  const { at, lines, ...rest } = proposal;
  assert.deepEqual(rest, { kind: "proposal", n: 1, file: "git-config.json", key: "pr.title_template", old: "{type}: {summary}", new: "KEY-1 {summary}", reason: "the team puts the ticket key first", status: "pending" });
  assert.match(lines.apply, /^!.* human config apply 1$/, "the raw line stays on the record, for the report");
  assert.ok(Number.isFinite(Date.parse(at)), `when it was proposed: ${at}`);
  assert.deepEqual(JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "proposals.json"), "utf8")).proposals, [proposal], "it waits in the project's store, whatever run or unit is open");
  assert.equal(gitConfigText(repo), before);
});

test("refuses a value the file would not accept, and records nothing", () => {
  const repo = makeRepo({ configGlobs: [] });

  const { code, stderr } = pb(repo, "config", "propose", "git-config.json", "pr.stack_depth", "deep", "--reason", "more stacking");

  assert.equal(code, 1);
  assert.match(stderr, /pr\.stack_depth" must be a non-negative integer/);
  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "proposals.json")), false);
});

test("the human's apply writes the change and records it as known, so neither the unit nor the run reads it as changed", () => {
  const repo = makeRepo({ configGlobs: [] });
  const oldHash = hashOf(gitConfigPath(repo));
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", gitConfigHash: oldHash, tasks: [], commits: [] }));
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, gitConfigHash: oldHash }));
  pb(repo, "config", "propose", "git-config.json", "pr.title_template", "KEY-1 {summary}", "--reason", "the team puts the ticket key first");

  const { code, stdout, stderr } = pb(repo, "human", "config", "apply", "1");

  assert.equal(code, 0, stderr);
  assert.equal(JSON.parse(gitConfigText(repo)).pr.title_template, "KEY-1 {summary}");
  const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  const newHash = hashOf(gitConfigPath(repo));
  assert.equal(isKnownConfig(repo.dir, "git-config.json", unit.gitConfigHash, newHash), true, "the unit's pin reaches the file by the recorded change");
  assert.equal(isKnownConfig(repo.dir, "git-config.json", repo.ledger().gitConfigHash, newHash), true, "and so does the run's");
  assert.equal(JSON.parse(stdout).proposal.status, "applied");
});

test("the human's refuse leaves the file as it was and closes the proposal", () => {
  const repo = makeRepo({ configGlobs: [] });
  const before = gitConfigText(repo);
  pb(repo, "config", "propose", "git-config.json", "pr.title_template", "KEY-1 {summary}", "--reason", "the team puts the ticket key first");

  const { code, stdout, stderr } = pb(repo, "human", "config", "refuse", "1");

  assert.equal(code, 0, stderr);
  assert.equal(gitConfigText(repo), before);
  assert.equal(JSON.parse(stdout).proposal.status, "refused");
  assert.equal(pb(repo, "human", "config", "apply", "1").code, 1);
});

test("an applied test-config change is accepted by the run, as the human's own edit would be", () => {
  const repo = makeRepo();
  pb(repo, "config", "propose", "test-config.json", "runners.fake.run_args", '["--quiet"]', "--reason", "less noise");

  const { code, stderr } = pb(repo, "human", "config", "apply", "1");

  assert.equal(code, 0, stderr);
  const path = join(repo.dir, ".pairingbuddy", "test-config.json");
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).runners.fake.run_args, ["--quiet"]);
  assert.equal(isKnownConfig(repo.dir, "test-config.json", repo.ledger().configHash, hashOf(path)), true);
});

test("an applied change is known to a run pinned at the old file, as a parked unit's run is", () => {
  const repo = makeRepo();
  const path = join(repo.dir, ".pairingbuddy", "test-config.json");
  const oldHash = hashOf(path);
  rmSync(join(repo.dir, ".pairingbuddy", "run", "task"), { recursive: true, force: true });
  pb(repo, "config", "propose", "test-config.json", "runners.fake.timeout_seconds", "600", "--reason", "the suite needs longer");

  const { code, stderr } = pb(repo, "human", "config", "apply", "1");

  assert.equal(code, 0, stderr);
  assert.equal(readTestConfig(repo.dir, oldHash).runners.fake.timeout_seconds, 600);
});

test("tells the session the human applies or refuses the change in /pb-questions, with no line to type", () => {
  const repo = makeRepo({ configGlobs: [] });

  const { stdout } = pb(repo, "config", "propose", "git-config.json", "pr.title_template", "KEY-1 {summary}", "--reason", "the team puts the ticket key first");

  const { next, apply, refuse } = JSON.parse(stdout);
  assert.match(next, /apply or refuse it in \/pb-questions/);
  assert.equal(apply, undefined);
  assert.equal(refuse, undefined);
});

test("tells the session to go on with the config as it stands, as only publishing waits for the answer", () => {
  const repo = makeRepo({ configGlobs: [] });

  const { stdout } = pb(repo, "config", "propose", "git-config.json", "pr.title_template", "KEY-1 {summary}", "--reason", "the team puts the ticket key first");

  const { next } = JSON.parse(stdout);
  assert.match(next, /go on/);
  assert.doesNotMatch(next, /wait for their answer/);
});

test("with no run or unit open the file is not pinned, so pb says to edit it directly", () => {
  const repo = makeRepo({ configGlobs: [], openTask: false });
  rmSync(join(repo.dir, ".pairingbuddy", "run"), { recursive: true, force: true });

  const { code, stderr } = pb(repo, "config", "propose", "git-config.json", "pr.title_template", "KEY-1 {summary}", "--reason", "x");

  assert.equal(code, 1);
  assert.match(stderr, /no run or unit is open.*edit .*git-config\.json directly/);
});

test("a structured value the Bash guard refuses inline arrives from the file the session wrote, or from stdin", () => {
  const repo = makeRepo({ configGlobs: [] });
  const generated = [{ command: "node scripts/build-workflows.mjs", check: "node scripts/build-workflows.mjs --check", outputs: ["workflows/*.js"] }];
  mkdirSync(join(repo.dir, ".pairingbuddy", "run", "input"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "input", "generated.json"), `${JSON.stringify(generated)}\n`);

  const fromFile = pb(repo, "config", "propose", "git-config.json", "generated", "--value-file", ".pairingbuddy/run/input/generated.json", "--reason", "declare the workflow build");
  const fromStdin = spawnSync(process.execPath, [CLI, "config", "propose", "git-config.json", "pr.title_template", "--value-file", "-", "--reason", "x"], { cwd: repo.dir, encoding: "utf8", input: "{type}: {summary}?\n" });

  assert.equal(fromFile.code, 0, fromFile.stderr);
  assert.deepEqual(JSON.parse(fromFile.stdout).proposal.new, generated);
  assert.equal(fromStdin.status, 0, fromStdin.stderr);
  assert.equal(JSON.parse(fromStdin.stdout).proposal.new, "{type}: {summary}?");
});

// Each persistent .pairingbuddy file has one home: a linked worktree with none of its own reads the main checkout's, and
// the human's apply writes that same file (shared-node/plan-store.mjs configFileOf). Live: a run in a linked worktree read
// a config the worktree lacked, and would have fallen back to pb's default branch names.
test("a linked worktree with no config of its own reads the main checkout's, and the human's apply writes it there", () => {
  const repo = makeRepo({ configGlobs: [] });
  writeFileSync(gitConfigPath(repo), JSON.stringify({ config_globs: [], branch_template: "feat/{slug}" }));
  const worktree = join(mkdtempSync(join(tmpdir(), "pb-wt-")), "wt");
  execFileSync("git", ["worktree", "add", "-q", "-b", "wt", worktree], { cwd: repo.dir, stdio: "ignore" });
  mkdirSync(join(worktree, ".pairingbuddy", "run"), { recursive: true });
  const linked = { dir: worktree };

  assert.equal(loadGitConfig(worktree).branch_template, "feat/{slug}");
  assert.equal(validatedConfigHash(worktree), hashOf(join(repo.dir, ".pairingbuddy", "test-config.json")));
  assert.equal(pb(linked, "config", "propose", "git-config.json", "pr.title_template", "KEY-1 {summary}", "--reason", "ticket key first").code, 0);
  const { code, stderr } = pb(linked, "human", "config", "apply", "1");

  assert.equal(code, 0, stderr);
  assert.equal(JSON.parse(gitConfigText(repo)).pr.title_template, "KEY-1 {summary}");
  assert.deepEqual(readdirSync(join(worktree, ".pairingbuddy")), ["run"], "the worktree keeps no copy of its own");
});

// A proposal is a fact about the project, not about a run (live: a runner proposal was 1, then 3 after a task ended, so an
// apply given earlier named another change). Its number outlives the run and is never given to another change.
test("proposals outlive the run: their numbers stand, a new one gets a new number, and applying one applies that one", () => {
  const repo = makeRepo({ configGlobs: [] });
  const propose = (key, value) => JSON.parse(pb(repo, "config", "propose", "git-config.json", key, value, "--reason", "r").stdout).proposal.n;
  const [a, b] = [propose("pr.title_template", "A {summary}"), propose("branch_template", "b/{slug}")];
  assert.equal(pb(repo, "human", "abandon").code, 0);
  mkdirSync(join(repo.dir, ".pairingbuddy", "run", "task"), { recursive: true });

  const c = propose("pr.body_template", "C");

  assert.deepEqual(JSON.parse(pb(repo, "human", "config", "show").stdout).pending.map(({ n }) => n), [a, b, c]);
  assert.equal(new Set([a, b, c]).size, 3, "C takes a number no other change had");
  assert.equal(pb(repo, "human", "config", "apply", String(a)).code, 0);
  assert.equal(JSON.parse(gitConfigText(repo)).pr.title_template, "A {summary}");
  assert.equal(JSON.parse(gitConfigText(repo)).branch_template, undefined, "B stays pending");
});
