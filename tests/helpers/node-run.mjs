// Runs listed test files with `node --test` and fails a run that proves nothing: no passing test, skipped or todo
// tests, a file that defines no tests, a missing file, a run past its timeout, or a process left running.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// Every process a run starts carries the run's token in its environment, whatever group it set up or whichever parent
// it lost, so what still runs with it after the run ended was left by the run. macOS shows the environment of the
// processes ps may read (not of its own system binaries, such as /bin/sleep); Linux keeps it in /proc.
export const LEFTOVER_TOKEN_ENV = "PB_TEST_FILE_TOKEN";
const LEFTOVER_SETTLE_MS = 500;
const COMMAND_SHOWN = 120;

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const failed = (command, stderr, stdout = "") => ({ command, status: 1, stdout, stderr });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** `ps -E -o pid=,command=` lines: { pid, command } of each that carries the token. */
export function pidsCarrying(text, token) {
  const mark = new RegExp(`(?:^|\\s)${LEFTOVER_TOKEN_ENV}=${escapeRegExp(token)}(?:\\s|$)`);
  const found = [];
  for (const line of text.split("\n")) {
    const row = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!row) continue;
    const held = mark.exec(row[2]);
    if (held) found.push({ pid: Number(row[1]), command: row[2].slice(0, held.index).trim() });
  }
  return found;
}

/** Whether a Linux /proc/<pid>/environ holds the token as its whole value. */
export function environCarries(environ, token) {
  const wanted = `${LEFTOVER_TOKEN_ENV}=${token}`;
  return environ.toString("latin1").split("\0").includes(wanted);
}

function runningWith(token) {
  if (process.platform === "darwin") {
    const out = spawnSync("ps", ["-A", "-ww", "-E", "-o", "pid=,command="], { encoding: "utf8", timeout: 5000 });
    return pidsCarrying(out.stdout ?? "", token);
  }
  const found = [];
  for (const name of readdirSync("/proc").filter((entry) => /^\d+$/.test(entry))) {
    try {
      if (!environCarries(readFileSync(`/proc/${name}/environ`), token)) continue;
      const command = readFileSync(`/proc/${name}/cmdline`).toString("utf8").replaceAll("\0", " ").trim();
      found.push({ pid: Number(name), command });
    } catch {
      continue;
    }
  }
  return found.filter(({ pid }) => pid !== process.pid);
}

/** Stops what a run left running and says what it was, or null when it left nothing. */
async function stopLeftovers(token) {
  const deadline = Date.now() + LEFTOVER_SETTLE_MS;
  let left = runningWith(token);
  while (left.length > 0 && Date.now() < deadline) {
    await sleep(50);
    left = runningWith(token);
  }
  if (left.length === 0) return null;
  for (const { pid } of left) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
  const noun = left.length === 1 ? "process" : "processes";
  const shown = left.map(({ pid, command }) => `${pid} ${command.slice(0, COMMAND_SHOWN)}`).join("; ");
  return `node --test left ${left.length} ${noun} running: ${shown}. They were stopped; a test must stop what it starts, on every path`;
}

/** Why a run that exited 0 still proved nothing, or null. */
export function problemWithRun(files, stdout) {
  const counts = {};
  for (const [, name, n] of stdout.matchAll(/^# (pass|skipped|todo) (\d+)$/gm)) counts[name] = Number(n);
  if (!counts.pass) return "no test passed";
  if (counts.skipped || counts.todo) return "tests were skipped or marked todo";
  // node reports a file that defines no tests as one passing test named after the file
  const empty = files.filter((file) => new RegExp(`^(not )?ok \\d+ - ${escapeRegExp(file)}$`, "m").test(stdout));
  if (empty.length > 0) return `these files ran no tests: ${empty.join(", ")}`;
  return null;
}

/** Runs `node --test` on the listed files: { status, stdout, stderr }. */
export async function runNodeTests(files, { cwd, timeoutMs = 300_000, env = process.env } = {}) {
  const command = ["node", "--test", "--test-reporter=tap", ...files];
  if (files.length === 0) return failed(command, "No JS test files listed");
  const missing = files.filter((file) => !existsSync(join(cwd, file)));
  if (missing.length > 0) return failed(command, `Missing JS test files: ${missing.join(", ")}`);

  const token = randomUUID().replaceAll("-", "");
  const childEnv = { ...env, [LEFTOVER_TOKEN_ENV]: token };
  delete childEnv.NODE_TEST_CONTEXT;
  const child = spawn(command[0], command.slice(1), { cwd, env: childEnv, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // already gone
    }
  }, timeoutMs);
  const status = await new Promise((done) => child.on("close", (code) => done(code ?? 1)));
  clearTimeout(timer);

  const left = await stopLeftovers(token);
  if (timedOut) return failed(command, `${stderr}\nnode --test timed out after ${timeoutMs / 1000}s`, stdout);
  if (left) return failed(command, `${stderr}\n${left}`, stdout);
  const problem = status === 0 ? problemWithRun(files, stdout) : null;
  if (problem) return failed(command, `${stderr}\nnode --test proved nothing: ${problem}`, stdout);
  return { command, status, stdout, stderr };
}
