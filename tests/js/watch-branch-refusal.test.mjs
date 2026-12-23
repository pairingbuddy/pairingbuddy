// Scenario: the watcher never drives a session on main, master or a protected branch.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { env, ROOT } from "./cli-repo-fixture.mjs";

const CLI = join(ROOT, "cli", "pb.mjs");

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// A checkout on the given branch, and a claude that records that it was started, then ends on an error only the human
// fixes, so a watcher that does start a session stops after it.
function makeCheckoutOn(branch) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "watch-refusal-")));
  tempDirs.push(parent);
  const dir = join(parent, "repo");
  mkdirSync(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" }).trim();
  git("init", "-q", "-b", branch);
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  git("add", ".");
  git("commit", "-q", "-m", "seed");
  const bin = join(parent, "fake-claude.mjs");
  const started = join(parent, "claude-started");
  writeFileSync(bin, `import { mkdirSync, writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(started)}, "");
mkdirSync(".pairingbuddy/run", { recursive: true });
writeFileSync(".pairingbuddy/run/stop-failure.json", JSON.stringify({ error: "billing_error", at: new Date().toISOString() }));
`);
  return { dir, command: `${process.execPath} ${bin}`, sessionStarted: () => existsSync(started) };
}

function watchSession(checkout) {
  return spawnSync(process.execPath, [CLI, "human", "watch", "--session", "night-session", "--hours", "1"], { cwd: checkout.dir, env: env({ PB_CLAUDE_BIN: checkout.command, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8", timeout: 30_000 });
}

test("watch on main or master exits non-zero naming the branch and starts no session", () => {
  for (const branch of ["main", "master"]) {
    const checkout = makeCheckoutOn(branch);

    const out = watchSession(checkout);

    assert.equal(checkout.sessionStarted(), false, `on ${branch}, no session is started: ${out.stderr}${out.stdout}`);
    assert.notEqual(out.status, 0, `on ${branch}, the watcher exits non-zero: ${out.stderr}${out.stdout}`);
    assert.match(`${out.stderr}${out.stdout}`, new RegExp(`branch ${branch}\\b`), `the refusal names the branch ${branch}`);
  }
});

test("watch on a branch the git config marks protected exits non-zero and starts no session", () => {
  const checkout = makeCheckoutOn("release");
  mkdirSync(join(checkout.dir, ".pairingbuddy"));
  writeFileSync(join(checkout.dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ protected_branches: ["main", "master", "release"] }));

  const out = watchSession(checkout);

  assert.equal(checkout.sessionStarted(), false, `no session is started: ${out.stderr}${out.stdout}`);
  assert.notEqual(out.status, 0, `the watcher exits non-zero: ${out.stderr}${out.stdout}`);
  assert.match(`${out.stderr}${out.stdout}`, /branch release\b/, "the refusal names the branch release");
});
