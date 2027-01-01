// The in-process pb runner tests use in place of spawning node: it must give what a real spawn gives, run each call in its
// own cwd and env, and leave the test process untouched.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as child from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";

import { env, makeRepo, ROOT } from "./cli-repo-fixture.mjs";
import { readCallResults } from "../../shared-node/call-results.mjs";
import { execFileSync, inProcessCalls, spawnSync } from "./pb-in-process.mjs";

const CLI = join(ROOT, "cli", "pb.mjs");
const shape = ({ status, stdout, stderr }) => ({ status, stdout, stderr });
// The same call on two repos made alike: in process on the first, a real spawn on the second. Outputs name no repo path.
const both = (make, args, opts = {}) => {
  const [a, b] = [make(), make()];
  return [shape(spawnSync(process.execPath, [CLI, ...args], { ...opts, cwd: a.dir })), shape(child.spawnSync(process.execPath, [CLI, ...args], { ...opts, cwd: b.dir }))];
};

describe("pb in process", () => {
  test("a verb that succeeds prints and exits as a real spawn does", () => {
    const before = inProcessCalls();
    const [inside, real] = both(makeRepo, ["status", "--action"], { encoding: "utf8", env: env() });
    assert.equal(inProcessCalls(), before + 1, "the call ran in process");
    assert.deepEqual(inside, real);
    assert.equal(inside.status, 0);
  });

  test("a usage error exits 2 with the same words on stderr", () => {
    const [inside, real] = both(makeRepo, ["no-such-verb"], { encoding: "utf8", env: env() });
    assert.deepEqual(inside, real);
    assert.equal(inside.status, 2);
  });

  test("a refusal exits 1 with the same words on stderr", () => {
    const [inside, real] = both(makeRepo, ["stage", "finish"], { encoding: "utf8", env: env() });
    assert.deepEqual(inside, real);
    assert.equal(inside.status, 1);
  });

  test("each call runs in its own cwd and env, and the test process keeps its own", () => {
    const cwd = process.cwd();
    const marker = process.env.PB_IN_PROCESS_MARK;
    const [ina, reala] = both(makeRepo, ["status", "--action"], { encoding: "utf8", env: env({ PAIRINGBUDDY_GATE_POLICY: "auto", PB_IN_PROCESS_MARK: "x" }) });
    const [inb, realb] = both(() => makeRepo({ openTask: false }), ["status", "--action"], { encoding: "utf8", env: env() });
    assert.deepEqual(ina, reala);
    assert.deepEqual(inb, realb);
    assert.equal(process.cwd(), cwd);
    assert.equal(process.env.PB_IN_PROCESS_MARK, marker);
  });

  test("a call with --call keeps pb's words and exit code as a real spawn does", () => {
    const inside = makeRepo();
    const real = makeRepo();
    spawnSync(process.execPath, [CLI, "stage", "finish", "--call", "k1"], { cwd: inside.dir, encoding: "utf8", env: env() });
    child.spawnSync(process.execPath, [CLI, "stage", "finish", "--call", "k1"], { cwd: real.dir, encoding: "utf8", env: env() });
    const strip = (rows) => rows.map(({ at, ...row }) => row);
    assert.deepEqual(strip(readCallResults(inside.dir, "k1")), strip(readCallResults(real.dir, "k1")));
    assert.equal(readCallResults(inside.dir, "k1").length, 1);
  });

  test("execFileSync returns stdout, and throws with status and stderr on a failure", () => {
    const repo = makeRepo();
    const out = execFileSync(process.execPath, [CLI, "status", "--action"], { cwd: repo.dir, encoding: "utf8", env: env() });
    assert.equal(out, child.execFileSync(process.execPath, [CLI, "status", "--action"], { cwd: repo.dir, encoding: "utf8", env: env() }));
    assert.throws(() => execFileSync(process.execPath, [CLI, "no-such-verb"], { cwd: repo.dir, encoding: "utf8", env: env() }), (e) => e.status === 2 && /unknown verb/.test(String(e.stderr)));
  });

  test("anything that is not pb is passed to the real spawn", () => {
    const before = inProcessCalls();
    assert.equal(spawnSync("sh", ["-c", "echo hi"], { encoding: "utf8" }).stdout, "hi\n");
    assert.equal(inProcessCalls(), before);
  });

  test("a job's own process is a real spawn", () => {
    const repo = makeRepo();
    const before = inProcessCalls();
    spawnSync(process.execPath, [CLI, "status", "--action"], { cwd: repo.dir, encoding: "utf8", env: env({ PB_JOB_DONE: join(repo.dir, "x.done") }) });
    assert.equal(inProcessCalls(), before);
  });

  // In process, process.cwd() is the call's cwd but a child process started with no cwd gets the test process's own: so
  // every child pb starts names its cwd (the launcher's own child runs in the launcher, a process of its own).
  test("every child process pb starts names its cwd", () => {
    const files = [join(ROOT, "cli", "pb.mjs"), ...readdirSync(join(ROOT, "shared-node")).filter((f) => f.endsWith(".mjs")).map((f) => join(ROOT, "shared-node", f))];
    const missing = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      if (!/from "node:child_process"/.test(text)) continue;
      for (const match of text.matchAll(/\b(execFileSync|spawnSync|execSync|spawn|execFile)\(/g)) {
        let depth = 1;
        let i = match.index + match[0].length;
        while (depth > 0 && i < text.length) depth += text[i] === "(" ? 1 : text[i] === ")" ? -1 : 0, i += 1;
        const call = text.slice(match.index, i);
        const inLauncher = file.endsWith("long-job.mjs") && call.includes("detached: true");
        if (!call.includes("cwd") && !inLauncher) missing.push(`${file.slice(ROOT.length + 1)}: ${call.slice(0, 80)}`);
      }
    }
    assert.deepEqual(missing, []);
  });
});

describe("pb in process, async", () => {
  test("execFile with a callback answers as node's does, side by side", async () => {
    const { execFile } = await import("./pb-in-process.mjs");
    const before = inProcessCalls();
    const call = (repo, args) => new Promise((done) => execFile(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: env() }, (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, stderr })));
    const real = (repo, args) => new Promise((done) => child.execFile(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: env() }, (error, stdout, stderr) => done({ code: error ? error.code : 0, stdout, stderr })));
    const [a, b, c, d] = [makeRepo(), makeRepo(), makeRepo(), makeRepo()];
    const inside = await Promise.all([call(a, ["status", "--action"]), call(b, ["no-such-verb"])]);
    const outside = await Promise.all([real(c, ["status", "--action"]), real(d, ["no-such-verb"])]);
    assert.deepEqual(inside, outside);
    assert.equal(inProcessCalls(), before + 2);
  });
});

describe("pb in process, what the OS would give a process", () => {
  test("~ is the call's own HOME", () => {
    const repo = makeRepo();
    const home = join(repo.dir, "home");
    mkdirSync(join(home, "Notes"), { recursive: true });
    const add = (run) => shape(run(process.execPath, [CLI, "human", "allow-folder", "add", "~/Notes"], { cwd: repo.dir, encoding: "utf8", env: env({ HOME: home, XDG_CONFIG_HOME: join(home, ".config") }) }));
    const inside = add(spawnSync);
    rmSync(join(home, ".config"), { recursive: true, force: true });
    const real = add(child.spawnSync);
    assert.deepEqual(inside, real);
    assert.deepEqual(JSON.parse(inside.stdout).folders, [join(home, "Notes")]);
  });

  test("util.promisify(execFile) gives stdout and stderr, and an error carrying them", async () => {
    const { promisify } = await import("node:util");
    const { execFile } = await import("./pb-in-process.mjs");
    const repo = makeRepo();
    const ok = await promisify(execFile)(process.execPath, [CLI, "status", "--action"], { cwd: repo.dir, encoding: "utf8", env: env() });
    assert.match(ok.stdout, /"ok":true/);
    await assert.rejects(promisify(execFile)(process.execPath, [CLI, "no-such-verb"], { cwd: repo.dir, encoding: "utf8", env: env() }), (e) => e.code === 2 && /unknown verb/.test(e.stderr));
    await assert.rejects(promisify(execFile)(process.execPath, ["-e", "console.error('boom'); process.exit(3)"], { encoding: "utf8" }), (e) => e.code === 3 && /boom/.test(e.stderr));
  });
});

describe("pb's hooks in process", () => {
  const HOOK = (name) => join(ROOT, "hooks", name);
  const payloads = (repo) => [
    ["gate-boot.mjs", { hook_event_name: "PreToolUse", session_id: "s1", cwd: repo.dir, tool_name: "Bash", tool_input: { command: "git push origin HEAD" } }],
    ["gate-boot.mjs", { hook_event_name: "PreToolUse", session_id: "s1", cwd: repo.dir, tool_name: "Read", tool_input: { file_path: join(repo.dir, "a.txt") } }],
    ["stop.mjs", { hook_event_name: "Stop", session_id: "s1", cwd: repo.dir, stop_hook_active: false }],
    ["runner-return.mjs", { hook_event_name: "PreToolUse", tool_name: "StructuredOutput", agent_type: "pairingbuddy:runner", cwd: repo.dir, session_id: "s1", tool_input: { pb_key: "k", cli_exit_code: 0, cli_output: "x" } }],
  ];

  test("each hook answers as its own process does, call after call", () => {
    const before = inProcessCalls();
    const [inside, real] = [makeRepo(), makeRepo()];
    const strip = (text, dir) => String(text).replaceAll(dir, "<repo>");
    let ran = 0;
    for (const [[name, a], [, b]] of payloads(inside).map((p, i) => [p, payloads(real)[i]])) {
      const got = shape(spawnSync(process.execPath, [HOOK(name)], { cwd: inside.dir, input: JSON.stringify(a), encoding: "utf8", env: env() }));
      const want = shape(child.spawnSync(process.execPath, [HOOK(name)], { cwd: real.dir, input: JSON.stringify(b), encoding: "utf8", env: env() }));
      assert.deepEqual({ ...got, stdout: strip(got.stdout, inside.dir), stderr: strip(got.stderr, inside.dir) }, { ...want, stdout: strip(want.stdout, real.dir), stderr: strip(want.stderr, real.dir) }, name);
      ran += 1;
    }
    assert.equal(inProcessCalls(), before + ran);
  });

  test("a hook run with execFile reads what the caller writes to its stdin", async () => {
    const { execFile } = await import("./pb-in-process.mjs");
    const repo = makeRepo();
    const [, payload] = payloads(repo)[0];
    const run = (exec) => new Promise((done) => {
      const proc = exec(process.execPath, [HOOK("gate-boot.mjs")], { cwd: repo.dir, encoding: "utf8", env: env() }, (error, stdout) => done({ code: error ? error.code : 0, stdout }));
      proc.stdin.end(JSON.stringify(payload));
    });
    assert.deepEqual(await run(execFile), await run(child.execFile));
  });
});

describe("spawn in process", () => {
  test("a hook run with spawn emits its output, exit and close as a real child does", async () => {
    const { spawn } = await import("./pb-in-process.mjs");
    const repo = makeRepo();
    const payload = { hook_event_name: "PreToolUse", session_id: "s1", cwd: repo.dir, tool_name: "Bash", tool_input: { command: "git push origin HEAD" } };
    const run = (make) => new Promise((done, fail) => {
      const proc = make(process.execPath, [join(ROOT, "hooks", "gate-boot.mjs")], { cwd: repo.dir, env: env(), stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      const events = [];
      proc.stdout.on("data", (d) => (stdout += d));
      proc.on("error", fail);
      proc.on("exit", () => events.push("exit"));
      proc.on("close", (code) => done({ code, stdout, events: [...events, "close"] }));
      proc.stdin.end(JSON.stringify(payload));
    });
    const before = inProcessCalls();
    const inside = await run(spawn);
    assert.equal(inProcessCalls(), before + 1);
    assert.deepEqual(inside, await run(child.spawn));
    assert.match(inside.stdout, /"permissionDecision":"deny"/);
  });
});

describe("long verbs in process", () => {
  // The suite command records who started it: the test process itself when the verb ran in the call, a job's own process
  // when it ran as a job.
  const recordingParent = (repo) => {
    writeFileSync(join(repo.dir, "fake.mjs"), 'import { appendFileSync } from "node:fs"; appendFileSync("parents.txt", process.ppid + "\\n");\n');
    return () => readFileSync(join(repo.dir, "parents.txt"), "utf8").trim().split("\n").map(Number);
  };

  test("a suite verb runs in the call itself, with no job, and answers as the real job does", () => {
    const [a, b] = [makeRepo(), makeRepo()];
    const [parentsA, parentsB] = [recordingParent(a), recordingParent(b)];
    const inside = shape(spawnSync(process.execPath, [CLI, "test", "--full"], { cwd: a.dir, encoding: "utf8", env: env() }));
    const real = shape(child.spawnSync(process.execPath, [CLI, "test", "--full"], { cwd: b.dir, encoding: "utf8", env: env() }));
    const masked = (r, dir) => ({ ...r, stdout: r.stdout.replaceAll(dir, "<repo>").replace(/"(startedAt|endedAt|at|durationMs|ms|seconds)":[^,}]+/g, '"$1":0') });
    assert.deepEqual(masked(inside, a.dir), masked(real, b.dir));
    assert.deepEqual(new Set(parentsA()), new Set([process.pid]), "the suite ran under the test process: no job");
    assert.equal(parentsB().includes(process.pid), false, "the binary ran it as a job");
  });

  test("a call that sets PB_JOB_WAIT_MS is about jobs, so it is a real spawn that runs a real job", () => {
    const repo = makeRepo();
    const parents = recordingParent(repo);
    const before = inProcessCalls();
    const run = spawnSync(process.execPath, [CLI, "test", "--full"], { cwd: repo.dir, encoding: "utf8", env: env({ PB_JOB_WAIT_MS: "60000" }) });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(inProcessCalls(), before);
    assert.equal(parents().includes(process.pid), false);
  });
});

// A pb that does not load (a syntax error in cli/pb.mjs) fails each call at once with the load error: a worker that died
// loading it would leave the caller blocked for ever, waiting on an answer nobody sends.
test("a pb that fails to load answers each call with the load error, never a silent hang", async () => {
  const dir = join(tmpdir(), `pb-broken-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  const broken = join(dir, "pb.mjs");
  writeFileSync(broken, "export function runCli( {\n");
  const worker = new Worker(new URL("./pb-in-process-worker.mjs", import.meta.url), { workerData: { cli: pathToFileURL(broken).href }, stdout: true, stderr: true });
  try {
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const { port1, port2 } = new MessageChannel();
    worker.postMessage({ port: port2, flag, cwd: dir, env: {}, script: null, args: ["status"], input: "" }, [port2]);
    const waited = await new Promise((done) => setTimeout(() => done(Atomics.wait(flag, 0, 0, 10_000)), 0));
    const answer = receiveMessageOnPort(port1)?.message;
    port1.close();

    assert.notEqual(waited, "timed-out", "the call is answered");
    assert.equal(answer?.status, 1);
    assert.match(answer?.stderr ?? "", /SyntaxError/);
  } finally {
    await worker.terminate();
    rmSync(dir, { recursive: true, force: true });
  }
});
