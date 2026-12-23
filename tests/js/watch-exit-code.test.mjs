// Scenario: the watcher's exit code tells done from not done. The other non-zero cases are pinned by older tests
// that this task changes. Placeholders: each one fails until its case is built.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { env, ROOT } from "./cli-repo-fixture.mjs";

const CLI = join(ROOT, "cli", "pb.mjs");

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// A checkout on main holding a committed one-task plan, inside a temp dir of its own, so a worktree made beside it goes too.
function makeCheckout() {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "watch-exit-")));
  tempDirs.push(parent);
  const dir = join(parent, "repo");
  mkdirSync(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "plan.md"), "# Plan\n\n## Tasks\n\n### Tracer 1: Greeting\n\n- [ ] Task 1: Say hello\n");
  git("add", ".");
  git("commit", "-q", "-m", "seed");
  return { parent, dir };
}

// A claude whose first run does all the plan's work: it ticks the one task, commits, and leaves no run, unit or question
// behind. A run after that has nothing to do; it ends on an error only the human fixes, so the test never waits on it.
function fakeClaudeThatFinishes(checkout) {
  const bin = join(checkout.parent, "fake-claude.mjs");
  const log = join(checkout.parent, "claude-calls.log");
  writeFileSync(bin, `import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, "run\\n");
if (readFileSync(${JSON.stringify(log)}, "utf8").split("\\n").filter(Boolean).length === 1) {
  writeFileSync("plan.md", readFileSync("plan.md", "utf8").replace("- [ ]", "- [x]"));
  execFileSync("git", ["commit", "-q", "-am", "say hello"]);
} else {
  mkdirSync(".pairingbuddy/run", { recursive: true });
  writeFileSync(".pairingbuddy/run/stop-failure.json", JSON.stringify({ error: "billing_error", at: new Date().toISOString() }));
}
`);
  return { command: `${process.execPath} ${bin}`, runs: () => readFileSync(log, "utf8").split("\n").filter(Boolean).length };
}

test("watch exits zero when the run is finished with nothing parked and no open question", () => {
  const checkout = makeCheckout();
  const claude = fakeClaudeThatFinishes(checkout);

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--plan", "plan.md", "--hours", "1"], { cwd: checkout.dir, env: env({ PB_CLAUDE_BIN: claude.command, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8", timeout: 30_000 });

  const said = `${out.stderr}${out.stdout}`;
  assert.equal(out.status, 0, `a finished run exits zero: ${said}`);
  assert.equal(claude.runs(), 1, `no session is resumed once every task of the plan is done: ${said}`);
});

test("watch reports time up and exits non-zero when the hours limit ends work left", () => {
  const checkout = makeCheckout();
  const idle = join(checkout.parent, "idle-claude.mjs");
  writeFileSync(idle, "");

  // A few milliseconds of hours: the limit is up before the plan's one task can be done.
  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--plan", "plan.md", "--hours", "0.000001"], { cwd: checkout.dir, env: env({ PB_CLAUDE_BIN: `${process.execPath} ${idle}`, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8", timeout: 30_000 });

  const said = `${out.stderr}${out.stdout}`;
  assert.match(out.stdout, /"result":"time-up"/, `the watcher reports time up: ${said}`);
  assert.ok(out.status > 0, `time up with work left exits non-zero, got ${out.status}: ${said}`);
});
