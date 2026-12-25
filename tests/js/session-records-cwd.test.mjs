import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readRecords } from "../../shared-node/control-session.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SESSION_START = join(ROOT, "hooks", "session-start.mjs");
const STOP = join(ROOT, "hooks", "stop.mjs");
const PB = join(ROOT, "cli", "pb.mjs");

test("start record stores the session cwd", () => {
  const home = mkdtempSync(join(tmpdir(), "session-records-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "session-records-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };

  try {
    // The hook process runs elsewhere, so only the payload can name the session's folder.
    spawnSync("node", [SESSION_START], { cwd: home, env, input: JSON.stringify({ session_id: "s1", cwd, source: "startup" }), encoding: "utf8" });

    const records = readRecords({ dir: join(home, ".pairingbuddy", "control", "records") });
    assert.equal(records.find((record) => record.session_id === "s1")?.cwd, cwd, "the session-start record stores the hook payload's cwd");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("done record stores the session cwd and the wake runs there", async () => {
  const home = mkdtempSync(join(tmpdir(), "session-records-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "session-records-cwd-"));
  const sender = mkdtempSync(join(tmpdir(), "session-records-sender-"));
  const bin = mkdtempSync(join(tmpdir(), "session-records-bin-"));
  const wakeLog = join(bin, "wake.log");
  const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const recordsDir = join(home, ".pairingbuddy", "control", "records");
  const woken = () => (existsSync(wakeLog) ? readFileSync(wakeLog, "utf8") : "");

  try {
    // A stand-in claude: it only records the folder it was started in and its arguments, so no real session starts.
    writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$(pwd -P) $*" >> "${wakeLog}"\n`);
    chmodSync(join(bin, "claude"), 0o755);
    mkdirSync(recordsDir, { recursive: true });

    // The hook process runs elsewhere, so only the payload can name the session's folder.
    spawnSync(process.execPath, [STOP], { cwd: home, env, input: JSON.stringify({ session_id: "s1", cwd, hook_event_name: "Stop" }), encoding: "utf8" });
    const done = readRecords({ dir: recordsDir }).find((record) => record.session_id === "s1");
    spawnSync(process.execPath, [PB, "human", "control-route", "task", "s1", "Start Task 150"], { cwd: sender, env, encoding: "utf8" });
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline && !woken().includes("\n")) await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(done?.state, "done", "the Stop hook records the session as done");
    assert.equal(done.cwd, cwd, "the done record stores the Stop hook payload's cwd");
    assert.ok(woken().startsWith(`${realpathSync(cwd)} --resume s1 `), `the wake runs in the session's folder, not the sender's: ${woken()}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    rmSync(sender, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});

test("rework placeholder start record keeps the cwd of the hook payload", () => {
  assert.fail("not implemented: the session-start record must store the cwd of the hook payload, the folder the wake runs in");
});

test("rework placeholder done record wake runs in the cwd of the stop payload", () => {
  assert.fail("not implemented: the done record must store the Stop payload cwd, and a routed task's wake must run in that folder");
});

test("edge 3 a done session is woken in the folder it started in after it changed directory", async () => {
  const home = mkdtempSync(join(tmpdir(), "session-records-home-"));
  const start = mkdtempSync(join(tmpdir(), "session-records-start-"));
  const moved = join(start, "moved");
  const sender = mkdtempSync(join(tmpdir(), "session-records-sender-"));
  const bin = mkdtempSync(join(tmpdir(), "session-records-bin-"));
  const wakeLog = join(bin, "wake.log");
  const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };
  const woken = () => (existsSync(wakeLog) ? readFileSync(wakeLog, "utf8") : "");
  const hook = (script, payload) => spawnSync(process.execPath, [script], { cwd: home, env, input: JSON.stringify({ session_id: "s1", ...payload }), encoding: "utf8" });

  try {
    // A stand-in claude: it only records the folder it was started in and its arguments, so no real session starts.
    writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "$(pwd -P) $*" >> "${wakeLog}"\n`);
    chmodSync(join(bin, "claude"), 0o755);
    mkdirSync(moved);

    hook(SESSION_START, { cwd: start, source: "startup" });
    // The session has since changed directory, so its Stop payload names the new folder.
    hook(STOP, { cwd: moved, hook_event_name: "Stop" });
    spawnSync(process.execPath, [PB, "human", "control-route", "task", "s1", "Start Task 150"], { cwd: sender, env, encoding: "utf8" });
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline && !woken().includes("\n")) await new Promise((resolve) => setTimeout(resolve, 20));

    assert.ok(woken().startsWith(`${realpathSync(start)} --resume s1 `), `the wake runs in the folder the session started in, not the one it changed to: ${woken()}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(start, { recursive: true, force: true });
    rmSync(sender, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});
