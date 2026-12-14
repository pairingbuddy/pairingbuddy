// spawnSync and execFileSync as node:child_process has them, except that a call of this repo's cli/pb.mjs runs in process:
// in one worker thread that loads pb once, through runCli, the function the binary runs (pb-in-process-worker.mjs). A test
// file imports these in place of node:child_process's and saves a node start and pb's load on every pb call. The caller
// blocks until pb answers, as with a real spawn. Everything else, and every pb call this cannot run as the binary would,
// goes to the real spawn: a job's own process (PB_JOB_DONE), another plugin's pb, inherited stdio, or PB_REAL_SPAWN=1 for
// the whole run (to compare against real spawns).
import * as childProcess from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = realpathSync(join(ROOT, "cli", "pb.mjs"));
const WORKER = new URL("./pb-in-process-worker.mjs", import.meta.url);

let worker = null;
let calls = 0;
// Async calls (execFile with a callback) share a few workers, so cases a test runs side by side still overlap.
const POOL_SIZE = 4;
const pool = [];

// How many pb calls ran in process so far (for tests of this runner).
export const inProcessCalls = () => calls;

function isThisPb(command, args, cwd) {
  if (command !== process.execPath && command !== "node") return false;
  if (!Array.isArray(args) || typeof args[0] !== "string") return false;
  const path = resolve(cwd, args[0]);
  try {
    return existsSync(path) && realpathSync(path) === CLI;
  } catch {
    return false;
  }
}

function runsInProcess(command, args, options) {
  if (process.env.PB_REAL_SPAWN === "1") return false;
  const cwd = options.cwd ?? process.cwd();
  if (!isThisPb(command, args, cwd)) return false;
  const env = options.env ?? process.env;
  if (typeof env.PB_JOB_DONE === "string" && env.PB_JOB_DONE !== "") return false;
  if (env.CLAUDE_PLUGIN_ROOT !== undefined && env.CLAUDE_PLUGIN_ROOT !== ROOT) return false;
  if (options.stdio === "inherit" || (Array.isArray(options.stdio) && options.stdio.includes("inherit"))) return false;
  return true;
}

function newWorker(onGone) {
  const made = new Worker(WORKER, { env: { ...process.env, CLAUDE_PLUGIN_ROOT: ROOT }, stdout: false, stderr: false });
  made.unref();
  made.on("exit", () => onGone(made));
  made.on("error", () => onGone(made));
  return made;
}

function theWorker() {
  if (worker === null) {
    worker = newWorker((gone) => {
      if (worker === gone) worker = null;
    });
  }
  return worker;
}

// The pool worker with the fewest calls waiting.
function poolWorker() {
  if (pool.length < POOL_SIZE) {
    const slot = { worker: null, waiting: 0 };
    slot.worker = newWorker(() => pool.splice(pool.indexOf(slot), 1));
    pool.push(slot);
  }
  return pool.reduce((best, slot) => (slot.waiting < best.waiting ? slot : best));
}

function asOutput(text, encoding) {
  return encoding === undefined || encoding === "buffer" ? Buffer.from(text, "utf8") : text;
}

function callInProcess(args, options) {
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const { port1, port2 } = new MessageChannel();
  const env = { ...(options.env ?? process.env) };
  theWorker().postMessage({ port: port2, flag, cwd: resolve(options.cwd ?? process.cwd()), env, args: args.slice(1) }, [port2]);
  calls += 1;
  const waited = Atomics.wait(flag, 0, 0, options.timeout > 0 ? options.timeout : undefined);
  const answer = receiveMessageOnPort(port1)?.message;
  port1.close();
  if (waited === "timed-out" || answer === undefined) {
    const stuck = worker;
    worker = null;
    stuck?.terminate();
    const error = Object.assign(new Error(`spawnSync ${process.execPath} ETIMEDOUT`), { code: "ETIMEDOUT" });
    return { pid: 0, output: [null, asOutput("", options.encoding), asOutput("", options.encoding)], stdout: asOutput("", options.encoding), stderr: asOutput("", options.encoding), status: null, signal: "SIGTERM", error };
  }
  const stdout = asOutput(answer.stdout, options.encoding);
  const stderr = asOutput(answer.stderr, options.encoding);
  return { pid: 0, output: [null, stdout, stderr], stdout, stderr, status: answer.status, signal: null };
}

export function spawnSync(command, args = [], options = {}) {
  if (!Array.isArray(args)) return childProcess.spawnSync(command, args, options);
  if (!runsInProcess(command, args, options)) return childProcess.spawnSync(command, args, options);
  return callInProcess(args, options);
}

export function execFileSync(command, args = [], options = {}) {
  if (!Array.isArray(args) || !runsInProcess(command, args, options)) return childProcess.execFileSync(command, args, options);
  const run = callInProcess(args, options);
  if (run.error !== undefined || run.status !== 0) {
    const error = run.error ?? new Error(`Command failed: ${command} ${args.join(" ")}\n${String(run.stderr)}`);
    Object.assign(error, { status: run.status, signal: run.signal, stdout: run.stdout, stderr: run.stderr, output: run.output });
    throw error;
  }
  return run.stdout;
}

// execFile with a callback: the call goes to a pool worker and the callback gets what node's would. The returned object
// stands in for the child process, which does not exist.
export function execFile(command, ...rest) {
  const callback = typeof rest[rest.length - 1] === "function" ? rest[rest.length - 1] : null;
  const args = Array.isArray(rest[0]) ? rest[0] : [];
  const options = rest.find((r, i) => i > 0 || !Array.isArray(r)) ?? {};
  const opts = typeof options === "object" && options !== null && typeof options !== "function" ? options : {};
  if (callback === null || !runsInProcess(command, args, opts)) return childProcess.execFile(command, ...rest);
  const slot = poolWorker();
  const { port1, port2 } = new MessageChannel();
  slot.waiting += 1;
  calls += 1;
  let timer = null;
  const finish = (status, stdout, stderr, killed = false) => {
    slot.waiting -= 1;
    clearTimeout(timer);
    port1.close();
    const out = asOutput(stdout, opts.encoding);
    const err = asOutput(stderr, opts.encoding);
    if (status === 0 && !killed) return callback(null, out, err);
    const error = Object.assign(new Error(`Command failed: ${command} ${args.join(" ")}\n${stderr}`), { code: killed ? null : status, killed, signal: killed ? "SIGTERM" : null, cmd: `${command} ${args.join(" ")}` });
    return callback(error, out, err);
  };
  port1.on("message", ({ status, stdout, stderr }) => finish(status, stdout, stderr));
  if (opts.timeout > 0) {
    timer = setTimeout(() => {
      slot.worker.terminate();
      finish(null, "", "", true);
    }, opts.timeout);
  }
  slot.worker.postMessage({ port: port2, flag: null, cwd: resolve(opts.cwd ?? process.cwd()), env: { ...(opts.env ?? process.env) }, args: args.slice(1) }, [port2]);
  return { pid: 0, stdin: null, stdout: null, stderr: null, on() {}, once() {}, kill() {} };
}

// util.promisify(execFile) as node's: { stdout, stderr }, or an error carrying them.
execFile[promisify.custom] = (command, args = [], options = {}) => {
  if (!Array.isArray(args) || !runsInProcess(command, args, options ?? {})) return promisify(childProcess.execFile)(command, args, options);
  return new Promise((done, fail) => {
    execFile(command, args, options ?? {}, (error, stdout, stderr) => (error ? fail(Object.assign(error, { stdout, stderr })) : done({ stdout, stderr })));
  });
};

export const { spawn, exec, execSync, fork } = childProcess;
