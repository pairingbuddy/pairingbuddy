import "./isolated-tmpdir.mjs";
// pb has one root, the project a session's folder is in: a hook fired from a subfolder writes under the root's
// .pairingbuddy/, and a stray one an older build left below the root holding only hook files is removed.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { findSessionHome, sweepStrayState } from "../../shared-node/run-root.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

// An orders repo: a .git at the top and a workspace package below it.
function ordersRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "orders-")));
  dirs.push(dir);
  mkdirSync(join(dir, ".git"));
  mkdirSync(join(dir, "packages", "orders"), { recursive: true });
  return dir;
}

function put(path, text = "{}") {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function hook(name, cwd, payload = {}, env = {}) {
  const input = JSON.stringify({ session_id: "s1", cwd, hook_event_name: "PostToolUse", ...payload });
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", name)], { cwd, input, encoding: "utf8", env: { ...process.env, PAIRINGBUDDY_SOLO: "", ...env } });
  assert.equal(result.status, 0, result.stderr);
}

test("a hook fired from a subfolder writes its state under the root", () => {
  const repo = ordersRepo();
  const sub = join(repo, "packages", "orders");
  hook("guardian.mjs", sub, { tool_name: "Bash" });
  assert.ok(existsSync(join(repo, ".pairingbuddy", "hooks", "s1.json")));
  assert.ok(!existsSync(join(sub, ".pairingbuddy")));
});

test("solo progress fired from a subfolder writes under the root", () => {
  const repo = ordersRepo();
  const sub = join(repo, "packages", "orders");
  mkdirSync(join(repo, ".pairingbuddy"));
  hook("solo-progress.mjs", sub, { tool_name: "Agent", tool_input: { subagent_type: "widget" } }, { PAIRINGBUDDY_SOLO: "true" });
  assert.ok(existsSync(join(repo, ".pairingbuddy", "solo-progress.log")));
});

test("a stray .pairingbuddy holding only hook files is removed, one holding anything else is kept", () => {
  const repo = ordersRepo();
  put(join(repo, "packages", "orders", ".pairingbuddy", "hooks", "s0.json"));
  put(join(repo, "packages", "widget", ".pairingbuddy", "hooks", "s0.json"));
  put(join(repo, "packages", "widget", ".pairingbuddy", "notes.txt"), "mine");
  sweepStrayState(repo);
  assert.ok(!existsSync(join(repo, "packages", "orders", ".pairingbuddy")));
  assert.ok(existsSync(join(repo, "packages", "widget", ".pairingbuddy", "notes.txt")));
});

test("the session start sweeps the strays below the root", () => {
  const repo = ordersRepo();
  put(join(repo, "packages", "orders", ".pairingbuddy", "hooks", "s0.json"));
  hook("session-start.mjs", repo, { hook_event_name: "SessionStart", source: "startup" });
  assert.ok(!existsSync(join(repo, "packages", "orders", ".pairingbuddy")));
});

test("a session's home is the root, never a stray below it", () => {
  const repo = ordersRepo();
  mkdirSync(join(repo, ".pairingbuddy"));
  put(join(repo, "packages", "orders", ".pairingbuddy", "hooks", "s0.json"));
  assert.equal(findSessionHome(join(repo, "packages", "orders"), "s9"), repo);
});
