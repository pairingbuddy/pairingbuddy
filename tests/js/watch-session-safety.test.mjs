// Scenario: the guards the old script gave still hold under the watcher. Placeholders: each one fails until its case is built.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { env, ROOT } from "./cli-repo-fixture.mjs";

const CLI = join(ROOT, "cli", "pb.mjs");

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// A checkout on main with plan.md and a bare origin a push would reach, inside a temp dir of its own.
function makeCheckout() {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "watch-safety-")));
  tempDirs.push(parent);
  const dir = join(parent, "repo");
  const origin = join(parent, "origin.git");
  mkdirSync(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" }).trim();
  git("init", "-q", "--bare", "-b", "main", origin);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "plan.md"), "# Plan\n\n- [ ] Task 1: Say hello\n");
  git("add", ".");
  git("commit", "-q", "-m", "seed");
  git("remote", "add", "origin", origin);
  git("push", "-q", "-u", "origin", "main");
  return { parent, dir };
}

// A claude whose first run ends with work left and whose second ends on an error only the human fixes.
function fakeClaude(parent) {
  const bin = join(parent, "fake-claude.mjs");
  const log = join(parent, "claude-calls.log");
  writeFileSync(bin, `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, "run " + (process.env.ANTHROPIC_API_KEY ?? "no-key") + "\\n");
if (readFileSync(${JSON.stringify(log)}, "utf8").split("\\n").filter(Boolean).length > 1) {
  mkdirSync(".pairingbuddy/run", { recursive: true });
  writeFileSync(".pairingbuddy/run/stop-failure.json", JSON.stringify({ error: "billing_error", at: new Date().toISOString() }));
}
`);
  const lines = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
  const runs = () => lines().length;
  const apiKeys = () => lines().map((line) => line.slice("run ".length));
  return { command: `${process.execPath} ${bin}`, runs, apiKeys };
}

// Records every git command, through git's own trace, and every gh call, through a gh first on the PATH.
function recorders(parent) {
  const gitTrace = join(parent, "git-trace.jsonl");
  const ghLog = join(parent, "gh-calls.log");
  const bin = join(parent, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$@" >> '${ghLog}'\nexit 1\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const lines = (path) => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : []);
  return {
    env: { GIT_TRACE2_EVENT: gitTrace, PATH: `${bin}${delimiter}${process.env.PATH}` },
    gitCommands: () => lines(gitTrace).map((line) => JSON.parse(line)).filter(({ event }) => event === "cmd_name").map(({ name }) => name),
    ghCalls: () => lines(ghLog),
  };
}

test("a whole watcher run from the entry point makes no git push and no gh call", () => {
  const checkout = makeCheckout();
  const claude = fakeClaude(checkout.parent);
  const recorded = recorders(checkout.parent);

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--plan", "plan.md", "--hours", "1"], { cwd: checkout.dir, env: env({ ...recorded.env, PB_CLAUDE_BIN: claude.command, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8", timeout: 30_000 });

  assert.equal(claude.runs(), 2, `the watcher ran its session and resumed it: ${out.stderr}${out.stdout}`);
  const commands = recorded.gitCommands();
  assert.ok(commands.includes("worktree"), "the git record covers the worktree setup");
  assert.deepEqual(commands.filter((name) => name === "push" || name === "send-pack"), [], "the watcher pushes nothing");
  assert.deepEqual(recorded.ghCalls(), [], "the watcher makes no gh call");
});

test("with the opt-in flag the session keeps ANTHROPIC_API_KEY", () => {
  const checkout = makeCheckout();
  const claude = fakeClaude(checkout.parent);

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--plan", "plan.md", "--use-api-key", "--hours", "1"], { cwd: checkout.dir, env: env({ ANTHROPIC_API_KEY: "not-a-real-key", PB_CLAUDE_BIN: claude.command, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8", timeout: 30_000 });

  assert.deepEqual(claude.apiKeys(), ["not-a-real-key", "not-a-real-key"], `the first session and its resume both keep the key: ${out.stderr}${out.stdout}`);
});
