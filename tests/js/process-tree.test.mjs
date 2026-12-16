// The one rule every test or suite process pb starts runs under (shared-node/process-tree.mjs): what a stop at the limit
// takes down. A node runner with no limit ran six JS test files on broken code for 23 minutes, and its children had to be
// killed by hand (2026-12-16): a stop takes the whole tree, children that set up a group of their own included.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RUN_TOKEN_ENV, parsePs, runTokenEnv, stopTree, tokensOfEnviron, treeOf } from "../../shared-node/process-tree.mjs";

const row = (pid, ppid, pgid = ppid) => ({ pid, ppid, pgid });

test("the tree of a run is its descendants and every process in its group, and the groups they lead", () => {
  const rows = [
    row(10, 1, 10), // the run, leader of its own group
    row(11, 10, 10), // a child
    row(12, 11, 12), // a grandchild that set up a group of its own (detached)
    row(13, 12, 12), // its child
    row(14, 1, 10), // a child left in the group after its parent exited
    row(15, 1, 12), // a child of the detached group, its parent gone
    row(20, 1, 20), // someone else's process
    row(21, 20, 20),
  ];

  assert.deepEqual([...treeOf(10, rows)].sort((a, b) => a - b), [10, 11, 12, 13, 14, 15]);
});

test("ps output reads as rows, and a line it cannot read is left out", () => {
  assert.deepEqual(parsePs("  10     1    10\n 11 10 10\nnot a row\n\n"), [row(10, 1, 10), row(11, 10, 10)]);
});

// A grandchild that set up a group of its own, whose parent exited before the stop, is linked to the run by nothing but
// the token pb put in the environment of everything the run started (2026-12-16).
test("a process that carries the run's token is in its tree, with what it started, wherever its parent went", () => {
  const rows = [
    row(10, 1, 10),
    { pid: 30, ppid: 1, pgid: 30, tokens: ["tok-a"] }, // orphaned, a group of its own
    row(31, 30, 30), // its child
    { pid: 40, ppid: 1, pgid: 40, tokens: ["tok-b"] }, // another run's
  ];

  assert.deepEqual([...treeOf(10, rows, "tok-a")].sort((a, b) => a - b), [10, 30, 31]);
  assert.deepEqual([...treeOf(10, rows)].sort((a, b) => a - b), [10], "no token, no link");
});

test("ps with the environment reads each process's run tokens, and only from the token's own variable", () => {
  const text = [
    `  30     1    30 node -e setInterval(()=>{},1000) HOME=/x ${RUN_TOKEN_ENV}=outer,tok-a TERM=xterm`,
    `  31    30    30 node child.js ${RUN_TOKEN_ENV}=tok-a`,
    `  32     1    32 grep X${RUN_TOKEN_ENV}=tok-a`,
    `  33     1    33 /usr/bin/sleep 5`,
  ].join("\n");

  assert.deepEqual(parsePs(text), [
    { pid: 30, ppid: 1, pgid: 30, tokens: ["outer", "tok-a"] },
    { pid: 31, ppid: 30, pgid: 30, tokens: ["tok-a"] },
    row(32, 1, 32),
    row(33, 1, 33),
  ]);
});

test("a Linux environ file reads as the run tokens it holds", () => {
  assert.deepEqual(tokensOfEnviron(`HOME=/x\0${RUN_TOKEN_ENV}=outer,tok-a\0TERM=xterm\0`), ["outer", "tok-a"]);
  assert.deepEqual(tokensOfEnviron("HOME=/x\0"), []);
  assert.deepEqual(tokensOfEnviron(""), []);
});

// A run started inside another run (pb's own suite runs pb) keeps the outer token, so the outer stop still finds it.
test("a run's token joins the tokens it inherited", () => {
  assert.equal(runTokenEnv({ [RUN_TOKEN_ENV]: "outer" }, "inner"), "outer,inner");
  assert.equal(runTokenEnv({}, "inner"), "inner");
});

test("a stop kills the processes that carry the run's token, and never pb itself", () => {
  const rows = [row(10, 1, 10), { pid: 30, ppid: 1, pgid: 30, tokens: ["tok-a"] }, { pid: process.pid, ppid: 1, pgid: 1, tokens: ["tok-a"] }];
  const killed = [];

  stopTree(10, { token: "tok-a", rows: () => rows, kill: (pid) => killed.push(pid) });

  assert.deepEqual(killed.sort((a, b) => a - b), [-30, -10, 10, 30]);
});

test("a stop kills the run's group, every process of its tree and the groups they lead, and a gone one never throws", () => {
  const rows = [row(10, 1, 10), row(11, 10, 10), row(12, 11, 12), row(13, 12, 12)];
  const killed = [];
  const kill = (pid, signal) => {
    killed.push([pid, signal]);
    if (pid === 13) throw Object.assign(new Error("gone"), { code: "ESRCH" });
    if (pid === -12) throw Object.assign(new Error("leader gone"), { code: "EPERM" });
  };

  stopTree(10, { rows: () => rows, kill });

  const targets = killed.map(([pid]) => pid).sort((a, b) => a - b);
  assert.deepEqual(targets, [-12, -10, 10, 11, 12, 13]);
  assert.ok(killed.every(([, signal]) => signal === "SIGKILL"));
});

test("a stop with no process listing still kills the run's group", () => {
  const killed = [];
  stopTree(10, { rows: () => { throw new Error("no ps"); }, kill: (pid) => killed.push(pid) });
  assert.deepEqual(killed, [-10]);
});

// The one wiring check: a real runner that sleeps past a tiny limit, with a child that set up a group of its own.
test("a run past its limit is stopped with its detached child, and its result names the runner and the limit", async () => {
  const { runPlan, failedRunsText } = await import("../../shared-node/test-run.mjs");
  const dir = mkdtempSync(join(tmpdir(), "pb-tree-"));
  const body = `
const { spawn } = require("node:child_process");
const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore" });
require("node:fs").writeFileSync("pids.json", JSON.stringify([child.pid]));
console.log("started");
setInterval(() => {}, 1000);
`;
  writeFileSync(join(dir, "hang.cjs"), body);

  const run = await runPlan({ runner: "node", argv: [process.execPath, "hang.cjs"], timeoutMs: 300 }, dir);

  assert.equal(run.timedOut, true);
  assert.equal(run.limitSeconds, 0.3);
  assert.match(failedRunsText([run]), /runner node timed out: pb stopped it at its 0\.3s limit \(timeout_seconds\)/);
  const [detached] = JSON.parse(readFileSync(join(dir, "pids.json"), "utf8"));
  const deadline = Date.now() + 1000;
  while (alive(detached) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
  assert.equal(alive(detached), false, "the detached child was stopped too");
});

// The token's wiring: a grandchild in a group of its own whose parent exited at once is linked to the run by nothing else.
test("nothing a run started outlives it: a detached grandchild whose parent exited is stopped when the run ends", async () => {
  const { runPlan } = await import("../../shared-node/test-run.mjs");
  const dir = mkdtempSync(join(tmpdir(), "pb-tree-"));
  const body = `
const { spawn } = require("node:child_process");
const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore" });
require("node:fs").writeFileSync("pids.json", JSON.stringify([child.pid]));
child.unref();
`;
  writeFileSync(join(dir, "orphan.cjs"), body);

  const run = await runPlan({ runner: "node", argv: [process.execPath, "orphan.cjs"], timeoutMs: 5000 }, dir);

  assert.equal(run.exitCode, 0);
  const [orphan] = JSON.parse(readFileSync(join(dir, "pids.json"), "utf8"));
  const deadline = Date.now() + 500;
  while (alive(orphan) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
  const left = alive(orphan);
  if (left) process.kill(orphan, "SIGKILL");
  assert.equal(left, false, "the orphaned grandchild was stopped");
});

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
