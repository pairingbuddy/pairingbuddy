// Scenario: in auto mode pb decides what it can and records it, instead of setting work aside for the human (ARCHITECTURE.md,
// "Plan to PRs unattended"). A gate the human answered with words pb takes as their guidance; a checkout that cannot run
// its tests opens its unit with the problem as a doubt pb decided; and the night watch takes over a run whose owner
// session's process is gone.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { ROOT, env, makeRepo, pb } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { autoDecide, routeOf } from "../../shared-node/auto-route.mjs";

const AUTO = { policy: { mode: "auto", source: "permission_mode" } };
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const unitOf = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const guidanceOf = (repo) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), "utf8")).guidance;

// ---------- a gate the human answered with words ----------

const ANSWER = "keep the widget cache as it is";
const answeredAtTaskEnd = (policy = AUTO) => ({
  ...policy,
  stage: { name: "code-safety-net", status: "done", runId: "wf_1", attempt: 1, startedAt: null },
  stages: [{ name: "code-config", status: "done", attempt: 1 }, { name: "code-safety-net", status: "done", attempt: 1 }],
  gates: { "G:task-end": { source: "human", answer: ANSWER } },
});

test("under auto, a gate the human answered with words is pb's to decide, never a set-aside", () => {
  const hold = { kind: "answered-gate", why: "it waits for the human's line at the task's end" };
  assert.equal(routeOf(hold), "decide");
  assert.deepEqual(autoDecide({ hold, clears: 0, park: null }), { do: "decide" });
  assert.deepEqual(autoDecide({ hold, clears: 0, park: "park" }), { do: "decide" });
});

test("under auto, pb status --action names pb gate eval for a gate the human answered with words", () => {
  const repo = makeRepo({ ledger: answeredAtTaskEnd() });

  const { code, stdout, stderr } = pb(repo, "status", "--action", "--json");

  assert.equal(code, 0, stderr);
  const result = pbJson(stdout);
  assert.equal(result.nothingCanGoOn, false);
  assert.match(result.action, /gate eval/);
  assert.doesNotMatch(result.action, /unit park/);
});

test("under auto, pb gate eval takes the human's words as guidance, passes the gate and records what pb decided", () => {
  const repo = makeRepo({ ledger: answeredAtTaskEnd() });
  writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [], questions: [] }));

  const { code, stdout, stderr } = pb(repo, "gate", "eval");

  assert.equal(code, 0, stderr);
  const result = pbJson(stdout);
  assert.equal(result.result, "auto-pass");
  const record = repo.ledger().gates["G:task-end"];
  assert.equal(record.source, "auto");
  assert.equal(record.answer, "approve");
  assert.equal(record.humanAnswer, ANSWER, "the gate record keeps what the human said");
  assert.ok(guidanceOf(repo).some(({ feedback }) => feedback.includes(ANSWER)), "their words are guidance the next agents read");
  assert.ok(unitOf(repo).questions.some((q) => q.answeredBy === "pb" && q.ambiguity.includes(ANSWER)), "the decision is listed for the end review");
});

test("outside auto, a gate the human answered with words still waits for their line", () => {
  const repo = makeRepo({ ledger: answeredAtTaskEnd({ policy: { mode: "default", source: "permission_mode" } }) });

  const { code, stdout, stderr } = pb(repo, "gate", "eval");

  assert.equal(code, 0, stderr);
  assert.equal(pbJson(stdout).result, "answered");
  assert.equal(repo.ledger().gates["G:task-end"].source, "human");
});

// ---------- a checkout that cannot run its tests ----------

test("a checkout that cannot run its tests opens its unit, with the problem as a doubt pb decided", () => {
  const repo = makeRepo({ remote: true, openTask: false });
  const config = { source_directory: ".", runners: { widget: { name: "widget", command: "no-such-widget-runner run", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "widget" };
  writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), JSON.stringify(config));

  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "widget");

  assert.equal(opened.code, 0, opened.stderr);
  assert.ok(existsSync(unitPath(repo)), "the unit is open");
  const [doubt] = unitOf(repo).questions;
  assert.equal(doubt.answeredBy, "pb");
  assert.match(doubt.ambiguity, /cannot run its tests/);
  assert.match(doubt.ambiguity, /no-such-widget-runner/);
});

// ---------- the night watch and a run whose owner is gone ----------

test("pb human watch takes over a run whose owner session's process is gone, before it resumes its own session", () => {
  const gone = 999_999;
  const repo = makeRepo({ ledger: { ...AUTO, owner: { sessionId: "gone-session", lastSeen: new Date().toISOString(), process: { v: 1, pid: gone, start: "Thu Jan  1 00:00:00 1970", host: hostname() } } } });
  const bin = join(repo.dir, ".pairingbuddy", "fake-claude.mjs");
  writeFileSync(bin, "process.exit(0);\n");

  spawnSync(process.execPath, [join(ROOT, "cli", "pb.mjs"), "human", "watch", "--session", "watch-session"], { cwd: repo.dir, env: env({ PB_CLAUDE_BIN: `${process.execPath} ${bin}`, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8" });

  assert.notEqual(repo.ledger().owner.sessionId, "gone-session", "the gone session no longer owns the run");
});
