// Every pb verb that runs a suite runs it as a job, with a run open or not: the Bash call that started it can be cut off
// (its 2-minute default, its 10-minute cap) while the suite goes on, and the same command again collects the result.
// pb unit status, which runs the full suite after a base merge, ran in place: a session's call was killed twice and each
// new call started the suite from nothing (T11w, 2026-12-11). A runner pb stops at its limit is reported as timed out,
// with its output kept, and the default limit fits a suite of this size.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isLongVerb } from "../../shared-node/long-job.mjs";
import { DEFAULT_TIMEOUT_SECONDS } from "../../shared-node/test-run.mjs";
import { ROOT, env, pbWithEnv, rebasedUnitRepo } from "./cli-repo-fixture.mjs";

const CLI = join(ROOT, "cli", "pb.mjs");
const STILL_RUNNING_EXIT = 75;

// ---------- which verbs run a suite ----------

// The CLI's top-level functions, each with the functions it calls or names as a value, read from its source with comments
// and strings left out; and the verb table. A verb runs a suite when its function reaches runPlan.
function verbsRunningASuite() {
  const src = readFileSync(CLI, "utf8");
  const decl = /^(?:export )?(?:async )?function\s+(\w+)|^(?:export )?const\s+(\w+)\s*=/;
  const fns = Object.create(null);
  let current = null;
  for (const line of src.split("\n")) {
    const m = decl.exec(line);
    if (m) {
      current = m[1] ?? m[2];
      fns[current] = "";
    }
    if (current) fns[current] += `${line}\n`;
  }
  const code = (body) => body.replace(/\/\/.*$/gm, "").replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
  const edges = (body) => [...new Set([...code(body).matchAll(/\b(\w+)\s*[([]|[:,[{(]\s*(\w+)\s*(?=[,}\])])/g)].map((m) => m[1] ?? m[2]))]
    .filter((name) => (name in fns || name === "runPlan") && !["main", "runVerb", "VERBS"].includes(name));
  const reaches = (start) => {
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length > 0) {
      const name = queue.shift();
      if (name === "runPlan") return true;
      for (const next of edges(fns[name] ?? "")) if (!seen.has(next)) seen.add(next) && queue.push(next);
    }
    return false;
  };
  const table = /export const VERBS = \{([\s\S]*?)\n\};/.exec(src)[1];
  const entries = [...table.matchAll(/(?:"([^"]+)"|(\w+))\s*:\s*(\w+)|(?<=[{,\s])(\w+)(?=,)/g)].map((m) => (m[3] ? [m[1] ?? m[2], m[3]] : [m[4], m[4]]));
  return entries.filter(([, fn]) => reaches(fn)).map(([verb]) => verb);
}

// The words each verb is called with when it runs a suite. pb test with no flag runs the step's own few tests in place.
const SUITE_WORDS = { test: ["--full"], checkpoint: ["--step", "red", "--key", "k"] };

test("every verb that reaches a suite run is a long verb, so it runs as a job", () => {
  const verbs = verbsRunningASuite();
  assert.ok(verbs.includes("unit status") && verbs.includes("test"), `the scan finds the suite verbs: ${verbs.join(", ")}`);
  const inPlace = verbs.filter((verb) => !isLongVerb(verb, SUITE_WORDS[verb] ?? []));
  assert.deepEqual(inPlace, [], `these verbs run a suite in the caller's process: ${inPlace.join(", ")}`);
});

// ---------- pb unit status as a job ----------

// A unit whose branch took a moved base, with a suite that logs each start and takes `ms`: pb unit status has to run it.
function slowRebasedUnit(ms, exitCode = 0) {
  const calls = "suite-calls.log";
  const suite = `(process.getBuiltinModule("node:fs").appendFileSync(${JSON.stringify(calls)}, "run\\n"), await new Promise((r) => setTimeout(r, ${ms})), ${exitCode})`;
  const fixture = rebasedUnitRepo({ suiteExitCode: suite, reconcile: "merge" });
  const runs = () => (existsSync(join(fixture.repo.dir, calls)) ? readFileSync(join(fixture.repo.dir, calls), "utf8").split("\n").filter(Boolean).length : 0);
  return { ...fixture, runs };
}

const unitStatus = (repo, waitMs) => pbWithEnv(repo, { PB_JOB_WAIT_MS: String(waitMs) }, "unit", "status");

test("pb unit status with no run open runs its suite as a job: a caller past the wait bound hears it is still running, and the same command collects the one run", () => {
  const { repo, runs } = slowRebasedUnit(1500);
  const first = unitStatus(repo, 200);
  assert.equal(first.code, STILL_RUNNING_EXIT, `${first.stderr}${first.stdout}`);
  assert.match(first.stderr, /still running: pb unit status\b.*run the same command again/);
  const second = unitStatus(repo, 20_000);
  assert.equal(second.code, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).status, "reconciled");
  assert.equal(runs(), 1, "the suite ran once");
});

// The Bash tool ends a call past its timeout with SIGTERM (exit 143): the caller goes, the suite does not.
test("a pb unit status caller ended by SIGTERM leaves its suite running, and the same command again collects it", async () => {
  const { repo, runs } = slowRebasedUnit(1500);
  const caller = spawn(process.execPath, [CLI, "unit", "status"], { cwd: repo.dir, env: env(), stdio: "ignore" });
  for (let waited = 0; runs() === 0 && waited < 10_000; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  caller.kill("SIGTERM");
  await new Promise((resolve) => caller.on("exit", resolve));
  const again = unitStatus(repo, 20_000);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).status, "reconciled");
  assert.equal(runs(), 1, "the suite ran once");
});

// A tool that ends a call past its timeout may end the caller's whole process tree, not only the caller (a pb test --full
// cut off at ten minutes took its job down with it, 2026-12-12): the job is no descendant of its caller, so it goes on.
function descendantsOf(pid) {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number));
  const found = [];
  for (let frontier = [pid]; frontier.length > 0; ) {
    const next = rows.filter(([, parent]) => frontier.includes(parent)).map(([child]) => child);
    found.push(...next);
    frontier = next;
  }
  return found;
}

test("a pb unit status caller whose whole process tree is ended leaves its suite running, and the same command again collects it", async () => {
  const { repo, runs } = slowRebasedUnit(2500);
  const caller = spawn(process.execPath, [CLI, "unit", "status"], { cwd: repo.dir, env: env(), stdio: "ignore" });
  for (let waited = 0; runs() === 0 && waited < 10_000; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  for (const pid of [caller.pid, ...descendantsOf(caller.pid)]) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
  await new Promise((resolve) => caller.on("exit", resolve));
  const again = unitStatus(repo, 20_000);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).status, "reconciled");
  assert.equal(runs(), 1, "the suite ran once");
});

// ---------- a runner pb stops at its limit ----------

// 540s cut off a ten-minute suite (2026-12-12); 1800s let a hung node runner go 23 minutes (2026-12-16).
test("the default runner limit fits a ten-minute suite and stops a hang within fifteen minutes", () => {
  assert.ok(DEFAULT_TIMEOUT_SECONDS >= 600 && DEFAULT_TIMEOUT_SECONDS <= 900, `default ${DEFAULT_TIMEOUT_SECONDS}s`);
});

// Every place that tells a human or an agent the default says the one the code uses.
test("the test-config schema and every agent that shows timeout_seconds name the default the code uses, and that it is shared", () => {
  const schema = JSON.parse(readFileSync(join(ROOT, "contracts", "schemas", "test-config.schema.json"), "utf8"));
  const said = [["the schema", schema.properties.runners.additionalProperties.properties.timeout_seconds.description]];
  for (const file of readdirSync(join(ROOT, "agents")).filter((name) => name.endsWith(".md"))) {
    const line = readFileSync(join(ROOT, "agents", file), "utf8").split("\n").find((text) => text.includes('"timeout_seconds"'));
    if (line !== undefined) said.push([file, line]);
  }
  assert.ok(said.length > 1, "agents show timeout_seconds");
  for (const [where, text] of said) {
    const defaults = [...text.matchAll(/default (\d+)/gi)].map(([, n]) => Number(n));
    assert.deepEqual(defaults, [DEFAULT_TIMEOUT_SECONDS], `${where}: ${text}`);
    assert.match(text, /whole process tree/, `${where}: ${text}`);
    assert.match(text, /runs in one pass share/, `${where} says a runner's runs in one pass share the limit: ${text}`);
  }
});

test("a suite stopped at its limit after a base merge is reported as timed out, with its output kept", () => {
  const { repo, unitFile } = slowRebasedUnit(5000);
  // A one-second limit on the runner, pinned as the unit's config.
  const configPath = join(repo.dir, ".pairingbuddy", "test-config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  config.runners.fake.timeout_seconds = 1;
  const text = JSON.stringify(config);
  writeFileSync(configPath, text);
  const unit = JSON.parse(readFileSync(unitFile, "utf8"));
  writeFileSync(unitFile, JSON.stringify({ ...unit, configHash: createHash("sha256").update(text).digest("hex") }, null, 2));
  const result = unitStatus(repo, 20_000);
  const said = `${result.stderr}${result.stdout}`;
  assert.match(said, /timed out: pb stopped it at its 1s limit \(timeout_seconds\)/, said);
  assert.doesNotMatch(said, /exit codes ,|exit codes $/m, "no empty exit code is printed");
  const kept = JSON.parse(readFileSync(unitFile, "utf8")).rebaseSuite;
  assert.equal(kept.passed, false);
  assert.equal(kept.failing?.[0]?.timedOut, true, JSON.stringify(kept));
  assert.equal(typeof kept.failing[0].excerpt, "string");
});

// macOS answers EPERM, not ESRCH, for a process group whose leader is already gone: the job then crashed in its own signal
// handler with its result lost (2026-12-12). A group that cannot be signalled is a group with nothing left to stop.
test("stopping a suite's process group that is already gone never throws", async () => {
  const { killGroup } = await import("../../shared-node/test-run.mjs");
  for (const code of ["ESRCH", "EPERM"]) {
    const kill = () => {
      throw Object.assign(new Error(`kill ${code}`), { code });
    };
    assert.doesNotThrow(() => killGroup(12345, kill), code);
  }
});
