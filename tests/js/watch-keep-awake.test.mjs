// Scenario: the watcher keeps the Mac awake itself while it runs.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";

import { env, ROOT } from "./cli-repo-fixture.mjs";

const CLI = join(ROOT, "cli", "pb.mjs");

const tempDirs = [];
const logs = [];
after(() => {
  for (const { pid } of logs.flatMap(readCalls)) if (isAlive(pid)) process.kill(pid);
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// The fake caffeinate's starts: one "<pid> <args>" line each.
function readCalls(log) {
  try {
    return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
      const [pid, ...args] = line.split(" ");
      return { pid: Number(pid), args };
    });
  } catch {
    return [];
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function diesWithin(pid, ms) {
  const until = Date.now() + ms;
  while (isAlive(pid) && Date.now() < until) pause(20);
  return !isAlive(pid);
}

// One watch on a feature branch, on the given platform, with a fake caffeinate first on PATH. The fake claude records the
// caffeinate it finds running (waiting a moment for it to start), then ends the watch as told: the human pauses the run,
// or an error only the human fixes makes the watcher stop itself.
function runWatch({ platform, end }) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "watch-awake-")));
  tempDirs.push(parent);
  const dir = join(parent, "repo");
  const bin = join(parent, "bin");
  mkdirSync(dir);
  mkdirSync(bin);
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: env(), stdio: "ignore" });
  git("init", "-q", "-b", "feature");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  git("add", ".");
  git("commit", "-q", "-m", "seed");

  const caffeinateLog = join(parent, "caffeinate.log");
  logs.push(caffeinateLog);
  writeFileSync(join(bin, "caffeinate"), `#!/bin/sh\necho "$$ $*" >> '${caffeinateLog}'\nexec sleep 20 >/dev/null 2>&1\n`);
  chmodSync(join(bin, "caffeinate"), 0o755);

  const platformShim = join(parent, "platform.mjs");
  writeFileSync(platformShim, `Object.defineProperty(process, "platform", { value: ${JSON.stringify(platform)} });\n`);

  const seenFile = join(parent, "seen.json");
  const claude = join(parent, "fake-claude.mjs");
  writeFileSync(claude, `import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const starts = () => { try { return readFileSync(${JSON.stringify(caffeinateLog)}, "utf8").split("\\n").filter(Boolean); } catch { return []; } };
const until = Date.now() + ${platform === "darwin" ? 1500 : 200};
while (starts().length === 0 && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
const running = starts().filter((line) => { try { process.kill(Number(line.split(" ")[0]), 0); return true; } catch { return false; } });
writeFileSync(${JSON.stringify(seenFile)}, JSON.stringify({ running }));
if (${JSON.stringify(end)} === "pause") {
  execFileSync(process.execPath, [${JSON.stringify(CLI)}, "human", "pause"], { stdio: "ignore" });
} else {
  mkdirSync(".pairingbuddy/run", { recursive: true });
  writeFileSync(".pairingbuddy/run/stop-failure.json", JSON.stringify({ error: "billing_error", at: new Date().toISOString() }));
}
`);

  const watchEnv = env({
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(platformShim).href}`.trim(),
    PB_CLAUDE_BIN: `${process.execPath} ${claude}`,
    PB_WATCH_SLEEP_SCALE: "0",
  });
  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--session", "night-1", "--hours", "1"], { cwd: dir, env: watchEnv, encoding: "utf8", timeout: 8_000 });

  let seen = null;
  try {
    seen = JSON.parse(readFileSync(seenFile, "utf8"));
  } catch {}
  return { out, seen, caffeinate: readCalls(caffeinateLog) };
}

test("on macOS the watcher runs caffeinate -i while it runs and stops it at every end", () => {
  const ends = [
    { end: "pause", succeeds: false, message: /paused by the human/ },
    { end: "stop", succeeds: false, message: /pb human watch stopped after 1 runs/ },
  ];
  for (const { end, succeeds, message } of ends) {
    const { out, seen, caffeinate } = runWatch({ platform: "darwin", end });

    const said = `${out.stderr}${out.stdout}`;
    assert.equal(out.error, undefined, `the watcher ending by ${end} exits without waiting on caffeinate: ${said}`);
    assert.equal(out.status === 0, succeeds, `the exit code of the watcher ending by ${end} is ${out.status}: ${said}`);
    assert.match(said, message, `the watcher ended by ${end}`);
    assert.ok(seen, `the watcher ending by ${end} ran a session: ${said}`);
    assert.equal(seen.running.length, 1, `caffeinate is running when the first session runs (end by ${end}): ${said}`);
    assert.equal(caffeinate.length, 1, `one caffeinate is started (end by ${end})`);
    assert.ok(caffeinate[0].args.includes("-i"), `caffeinate is started with -i: ${caffeinate[0].args.join(" ")}`);
    const { args } = caffeinate[0];
    assert.equal(args[args.indexOf("-w") + 1], String(out.pid), `caffeinate waits on the watcher's pid with -w: ${args.join(" ")}`);
    assert.ok(diesWithin(caffeinate[0].pid, 1_000),`caffeinate is no longer running after the watcher ended by ${end}`);
  }
});

test("off macOS no caffeinate is started and the watcher runs normally", () => {
  const { out, seen, caffeinate } = runWatch({ platform: "linux", end: "pause" });

  const said = `${out.stderr}${out.stdout}`;
  assert.equal(out.status, 1, `the watcher ends normally off macOS, not done: ${said}`);
  assert.match(said, /paused by the human/, "the watcher ended by the pause");
  assert.ok(seen, `the watcher ran a session: ${said}`);
  assert.deepEqual(caffeinate, [], "no caffeinate is started off macOS");
});
