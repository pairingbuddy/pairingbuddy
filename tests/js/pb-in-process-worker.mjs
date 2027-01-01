// The worker thread behind tests/js/pb-in-process.mjs: it loads pb once and runs each call through runCli, the function
// the binary runs, or runs a hook script afresh, with the call's own cwd, env, argv, stdin and output. A worker has its own
// process.env, and process.cwd() is pb's only way to its cwd (path.resolve reads it too), so neither leaks into the test
// process.
import fs from "node:fs";
import os from "node:os";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

// os.homedir() asks the OS, which reads the process's HOME, never this thread's: in a call it is the call's HOME, as in
// the process pb would have been. readFileSync(0) reads the call's stdin. Patched before pb and the hooks load, so their
// own imports see it.
const osHomedir = os.homedir;
os.homedir = () => process.env.HOME || osHomedir();
let stdin = "";
const fsReadFileSync = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  if (path !== 0 && path !== "/dev/stdin") return fsReadFileSync(path, ...rest);
  const encoding = typeof rest[0] === "string" ? rest[0] : rest[0]?.encoding;
  return encoding ? stdin : Buffer.from(stdin, "utf8");
};
// Writes straight to fd 1 or 2 are the call's output too.
let sinks = { 1: () => {}, 2: () => {} };
const fsWriteSync = fs.writeSync;
fs.writeSync = (fd, data, ...rest) => {
  if (fd !== 1 && fd !== 2) return fsWriteSync(fd, data, ...rest);
  const chunk = typeof data === "string" ? data : Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length).toString("utf8");
  sinks[fd](chunk);
  return Buffer.byteLength(chunk);
};
const fsWriteFileSync = fs.writeFileSync;
fs.writeFileSync = (path, data, ...rest) => {
  const fd = path === "/dev/stdout" ? 1 : path === "/dev/stderr" ? 2 : path;
  if (fd !== 1 && fd !== 2) return fsWriteFileSync(path, data, ...rest);
  sinks[fd](typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
};
syncBuiltinESMExports();

// A hook script runs at import, so each call imports it, and every hooks/ file it imports, afresh: as a new process would.
const HOOKS = pathToFileURL(`${dirname(dirname(dirname(fileURLToPath(import.meta.url))))}/hooks/`).href;
let fresh = 0;
registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    if (!resolved.url.startsWith(HOOKS)) return resolved;
    return { ...resolved, url: `${resolved.url.split("?")[0]}?call=${fresh}` };
  },
});

// A pb that fails to load (a syntax error) answers each call with its load error: a worker that died on it would leave the
// caller blocked in Atomics.wait for ever. workerData.cli names another pb to load (for the test of this).
const { runCli } = await import(workerData?.cli ?? "../../cli/pb.mjs").catch((error) => ({ runCli: () => Promise.reject(error) }));

class ExitCalled extends Error {
  constructor(code) {
    super(`process.exit(${code})`);
    this.code = code;
  }
}

const text = (chunk) => (typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));

function capture(stream, sink) {
  stream.write = (chunk, encoding, done) => {
    sink(text(chunk));
    const callback = typeof encoding === "function" ? encoding : done;
    if (typeof callback === "function") callback();
    return true;
  };
}

// A promise a verb dropped must not end the worker: it shows on the call's stderr instead.
let stderr = "";
process.on("unhandledRejection", (e) => {
  stderr += `pb: unexpected failure: ${e?.message ?? e}\n`;
});

// One call at a time: a call owns the worker's cwd, env and output until it answers.
let queue = Promise.resolve();
parentPort.on("message", (call) => {
  queue = queue.then(() => answer(call));
});

async function run(script, args) {
  // The caller waits for pb anyway, so a long verb runs in the call (calls about jobs never come here).
  if (script === null) return runCli(args, { atExit: (fn) => atExit.push(fn), jobs: false });
  process.argv = [process.execPath, script, ...args];
  fresh += 1;
  await import(`${pathToFileURL(script).href}?call=${fresh}`);
  return null;
}

let atExit = [];

async function answer({ port, flag, cwd, env, script, args, input }) {
  let stdout = "";
  stderr = "";
  sinks = { 1: (s) => (stdout += s), 2: (s) => (stderr += s) };
  capture(process.stdout, sinks[1]);
  capture(process.stderr, sinks[2]);
  process.cwd = () => cwd;
  for (const name of Object.keys(process.env)) delete process.env[name];
  Object.assign(process.env, env);
  process.exitCode = undefined;
  stdin = input ?? "";
  process.exit = (code) => {
    throw new ExitCalled(code ?? process.exitCode ?? 0);
  };
  atExit = [];
  let status;
  try {
    const failed = await run(script, args);
    status = failed ?? process.exitCode ?? 0;
  } catch (e) {
    // An error past runCli's own catch would have ended the process with node's code 1.
    if (e instanceof ExitCalled) status = e.code;
    else {
      stderr += `${e?.stack ?? e}\n`;
      status = 1;
    }
  }
  for (const fn of atExit) fn(status);
  process.exitCode = undefined;
  port.postMessage({ status, stdout, stderr });
  port.close();
  if (flag !== null) {
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  }
}
