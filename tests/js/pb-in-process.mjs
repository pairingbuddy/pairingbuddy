// spawnSync and execFileSync as node:child_process has them, except that a call of this repo's cli/pb.mjs runs in process:
// in one worker thread that loads pb once, through runCli, the function the binary runs (pb-in-process-worker.mjs). A test
// file imports these in place of node:child_process's and saves a node start and pb's load on every pb call. The caller
// blocks until pb answers, as with a real spawn. Everything else, and every pb call this cannot run as the binary would,
// goes to the real spawn: a job's own process (PB_JOB_DONE), a call about jobs (PB_JOB_WAIT_MS), another plugin's pb,
// inherited stdio, or PB_REAL_SPAWN=1 for the whole run (to compare against real spawns). In process, a long verb runs in
// the call with no job: the caller waits for it anyway.
import "./clear-session-env.mjs";
import * as childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = realpathSync(join(ROOT, "cli", "pb.mjs"));
const HOOKS = realpathSync(join(ROOT, "hooks"));
const WORKER = new URL("./pb-in-process-worker.mjs", import.meta.url);

let worker = null;
let calls = 0;
// Async calls (execFile with a callback) share a few workers, so cases a test runs side by side still overlap.
const POOL_SIZE = 4;
const pool = [];

// How many pb calls ran in process so far (for tests of this runner).
export const inProcessCalls = () => calls;

// What a node call runs, when it is this repo's pb or one of its hooks: { script } with script null for pb, the hook's
// path for a hook; else null.
function targetOf(command, args, cwd) {
  if (command !== process.execPath && command !== "node") return null;
  if (!Array.isArray(args) || typeof args[0] !== "string") return null;
  const path = resolve(cwd, args[0]);
  try {
    if (!existsSync(path)) return null;
    const real = realpathSync(path);
    if (real === CLI) return { script: null };
    if (dirname(real) === HOOKS && real.endsWith(".mjs")) return { script: real };
    return null;
  } catch {
    return null;
  }
}

function runsInProcess(command, args, options) {
  return inProcessTarget(command, args, options) !== null;
}

function inProcessTarget(command, args, options) {
  if (process.env.PB_REAL_SPAWN === "1") return null;
  const cwd = options.cwd ?? process.cwd();
  const target = targetOf(command, args, cwd);
  if (target === null) return null;
  const env = options.env ?? process.env;
  if (typeof env.PB_JOB_DONE === "string" && env.PB_JOB_DONE !== "") return null;
  // A test that sets PB_JOB_WAIT_MS is about jobs: callers, waiter marks and pids are real processes there.
  if (target.script === null && env.PB_JOB_WAIT_MS !== undefined) return null;
  if (env.CLAUDE_PLUGIN_ROOT !== undefined && env.CLAUDE_PLUGIN_ROOT !== ROOT) return null;
  if (options.stdio === "inherit" || (Array.isArray(options.stdio) && options.stdio.includes("inherit"))) return null;
  return target;
}

const inputText = (input) => (input === undefined || input === null ? "" : typeof input === "string" ? input : Buffer.from(input).toString("utf8"));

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

function callInProcess(target, args, options) {
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const { port1, port2 } = new MessageChannel();
  const env = { ...(options.env ?? process.env) };
  theWorker().postMessage({ port: port2, flag, cwd: resolve(options.cwd ?? process.cwd()), env, script: target.script, args: args.slice(1), input: inputText(options.input) }, [port2]);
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
  const target = Array.isArray(args) ? inProcessTarget(command, args, options) : null;
  if (target === null) return childProcess.spawnSync(command, args, options);
  return callInProcess(target, args, options);
}

export function execFileSync(command, args = [], options = {}) {
  const target = Array.isArray(args) ? inProcessTarget(command, args, options) : null;
  if (target === null) return childProcess.execFileSync(command, args, options);
  const run = callInProcess(target, args, options);
  if (run.error !== undefined || run.status !== 0) {
    const error = run.error ?? new Error(`Command failed: ${command} ${args.join(" ")}\n${String(run.stderr)}`);
    Object.assign(error, { status: run.status, signal: run.signal, stdout: run.stdout, stderr: run.stderr, output: run.output });
    throw error;
  }
  return run.stdout;
}

// An async call on a pool worker: onDone(status, stdout, stderr, killed). timeout ends it as node's would.
function dispatchAsync(target, args, opts, input, onDone) {
  const slot = poolWorker();
  const { port1, port2 } = new MessageChannel();
  slot.waiting += 1;
  calls += 1;
  let timer = null;
  const finish = (status, stdout, stderr, killed = false) => {
    slot.waiting -= 1;
    clearTimeout(timer);
    port1.close();
    onDone(status, stdout, stderr, killed);
  };
  port1.on("message", ({ status, stdout, stderr }) => finish(status, stdout, stderr));
  if (opts.timeout > 0) {
    timer = setTimeout(() => {
      slot.worker.terminate();
      finish(null, "", "", true);
    }, opts.timeout);
  }
  slot.worker.postMessage({ port: port2, flag: null, cwd: resolve(opts.cwd ?? process.cwd()), env: { ...(opts.env ?? process.env) }, script: target.script, args: args.slice(1), input }, [port2]);
}

// The stdin of a call that does not exist: pb reads none, so it starts at once; a hook reads all of it, so it starts
// when the caller ends stdin.
function fakeStdin(target, start) {
  if (target.script === null) {
    start("");
    return null;
  }
  let input = "";
  const stdin = new EventEmitter();
  stdin.write = (chunk) => {
    input += inputText(chunk);
    return true;
  };
  stdin.end = (chunk) => {
    if (chunk !== undefined && typeof chunk !== "function") input += inputText(chunk);
    start(input);
    return stdin;
  };
  return stdin;
}

// execFile with a callback: the call goes to a pool worker and the callback gets what node's would. The returned object
// stands in for the child process, which does not exist.
export function execFile(command, ...rest) {
  const callback = typeof rest[rest.length - 1] === "function" ? rest[rest.length - 1] : null;
  const args = Array.isArray(rest[0]) ? rest[0] : [];
  const options = rest.find((r, i) => i > 0 || !Array.isArray(r)) ?? {};
  const opts = typeof options === "object" && options !== null && typeof options !== "function" ? options : {};
  const target = callback === null ? null : inProcessTarget(command, args, opts);
  if (target === null) return childProcess.execFile(command, ...rest);
  const done = (status, stdout, stderr, killed) => {
    const out = asOutput(stdout, opts.encoding);
    const err = asOutput(stderr, opts.encoding);
    if (status === 0 && !killed) return callback(null, out, err);
    const error = Object.assign(new Error(`Command failed: ${command} ${args.join(" ")}\n${stderr}`), { code: killed ? null : status, killed, signal: killed ? "SIGTERM" : null, cmd: `${command} ${args.join(" ")}` });
    return callback(error, out, err);
  };
  const stdin = fakeStdin(target, (input) => dispatchAsync(target, args, opts, input, done));
  return { pid: 0, stdin, stdout: null, stderr: null, on() {}, once() {}, kill() {} };
}

const allPipes = (stdio) => stdio === undefined || stdio === "pipe" || (Array.isArray(stdio) && stdio.length <= 3 && stdio.every((s) => s === "pipe" || s === undefined));

// spawn with piped stdio: a stand-in child that emits data, exit and close as node's would.
export function spawn(command, args = [], options = {}) {
  const opts = Array.isArray(args) ? options ?? {} : args ?? {};
  const target = Array.isArray(args) && allPipes(opts.stdio) && !opts.detached ? inProcessTarget(command, args, opts) : null;
  if (target === null) return childProcess.spawn(command, args, options);
  const proc = new EventEmitter();
  const stream = () => Object.assign(new EventEmitter(), { setEncoding() {}, pipe() {}, resume() {} });
  proc.stdout = stream();
  proc.stderr = stream();
  proc.pid = 0;
  proc.kill = () => false;
  proc.exitCode = null;
  const done = (status, stdout, stderr, killed) => {
    if (stdout !== "") proc.stdout.emit("data", Buffer.from(stdout, "utf8"));
    if (stderr !== "") proc.stderr.emit("data", Buffer.from(stderr, "utf8"));
    proc.stdout.emit("end");
    proc.stderr.emit("end");
    proc.exitCode = killed ? null : status;
    proc.emit("exit", proc.exitCode, killed ? "SIGTERM" : null);
    proc.emit("close", proc.exitCode, killed ? "SIGTERM" : null);
  };
  proc.stdin = fakeStdin(target, (input) => setImmediate(() => dispatchAsync(target, args, opts, input, done)));
  return proc;
}

// util.promisify(execFile) as node's: { stdout, stderr }, or an error carrying them.
execFile[promisify.custom] = (command, args = [], options = {}) => {
  if (!Array.isArray(args) || !runsInProcess(command, args, options ?? {})) return promisify(childProcess.execFile)(command, args, options);
  return new Promise((done, fail) => {
    execFile(command, args, options ?? {}, (error, stdout, stderr) => (error ? fail(Object.assign(error, { stdout, stderr })) : done({ stdout, stderr })));
  });
};

export const { exec, execSync, fork } = childProcess;
