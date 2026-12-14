// The worker thread behind tests/js/pb-in-process.mjs: it loads pb once and runs each call through runCli, the function
// the binary runs, with the call's own cwd, env and output. A worker has its own process.env, and process.cwd() is pb's
// only way to its cwd (path.resolve reads it too), so neither leaks into the test process.
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
import { parentPort } from "node:worker_threads";

// os.homedir() asks the OS, which reads the process's HOME, never this thread's: in a call it is the call's HOME, as in
// the process pb would have been. Patched before pb loads, so its own import of homedir sees it.
const osHomedir = os.homedir;
os.homedir = () => process.env.HOME || osHomedir();
syncBuiltinESMExports();
const { runCli } = await import("../../cli/pb.mjs");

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

async function answer({ port, flag, cwd, env, args }) {
  let stdout = "";
  stderr = "";
  capture(process.stdout, (s) => (stdout += s));
  capture(process.stderr, (s) => (stderr += s));
  process.cwd = () => cwd;
  for (const name of Object.keys(process.env)) delete process.env[name];
  Object.assign(process.env, env);
  process.exitCode = undefined;
  process.exit = (code) => {
    throw new ExitCalled(code ?? process.exitCode ?? 0);
  };
  const atExit = [];
  let status;
  try {
    const failed = await runCli(args, { atExit: (fn) => atExit.push(fn) });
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
