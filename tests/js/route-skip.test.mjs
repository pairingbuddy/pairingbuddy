// Scenario: route-skip. pb names one next step. When that step is wrong (state the human changed, a unit the plan no longer
// has, a step pb cannot take as it stands), the session has one sanctioned way out: pb status --action --skip '<why>'. It
// records the doubt for the human, sets aside what the step named (a parked unit, the open unit parked, a plan unit) as a
// park like pb's own, on the inputs it was skipped on, touches no commit or branch, and names the next step with that one
// excluded. Once those inputs move (pb's build, the config, the base or head) the step is named again: a skip is never a
// wait only the human lifts. Only the true dead ends say to end the turn. A hold only the human lifts, or a safety
// refusal, is never skipped into acting.
// Real CLI and real hooks on temp repos.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { ROOT, builtOnce, env, ignorePlan, makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";

const SESSION = "skip-session";
const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
const asSession = { CLAUDE_CODE_SESSION_ID: SESSION, PAIRINGBUDDY_GATE_POLICY: "" };
const json = (said) => {
  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  return JSON.parse(said.stdout);
};
const status = (repo, build = "build-1") => json(pbWithEnv(repo, { ...asSession, PB_BUILD: build }, "status", "--action", "--json"));
const skip = (repo, why, build = "build-1") => json(pbWithEnv(repo, { ...asSession, PB_BUILD: build }, "status", "--action", "--skip", why, "--json"));
const parkedIds = (dir) => (existsSync(join(dir, ".pairingbuddy", "parked")) ? readdirSync(join(dir, ".pairingbuddy", "parked")).filter((id) => existsSync(join(dir, ".pairingbuddy", "parked", id, "parked.json"))) : []);
const entryOf = (dir, id) => JSON.parse(readFileSync(join(dir, ".pairingbuddy", "parked", id, "parked.json"), "utf8"));

// ---------- an open unit under auto, its run between stages ----------

const CONFIG_TEXT = '{"runners":{}}\n';
const DONE = [{ name: "code-scenarios", status: "done", runId: "wf_s", attempt: 1, startedAt: null }];

// A repo with one commit, an open unit and a code run under auto whose first stage is done: pb names the next step.
const openUnit = builtOnce(({ over = {} } = {}) => {
  const repo = makeRepo({ openTask: false });
  const dir = repo.dir;
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  ignorePlan(dir, ".pairingbuddy/test-config.json");
  git(dir, "switch", "-q", "-c", "feat/x");
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", branch: "feat/x", base: "main", baseSha: git(dir, "rev-parse", "HEAD"), tasks: [], commits: [] }));
  writeLedger(join(taskDir, "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: SESSION, lastSeen: new Date().toISOString() }, task: "Task 9: Rounding", plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" }, tree: { at: {} },
    stage: DONE[0], stages: DONE, gates: { "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null, ...over,
  });
  return { repo };
});

function stopHook(repo) {
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", "stop.mjs")], { cwd: repo.dir, env: env({ PAIRINGBUDDY_GATE_POLICY: "" }), input: JSON.stringify({ cwd: repo.dir, session_id: SESSION, permission_mode: "auto", hook_event_name: "Stop", stop_hook_active: false }), encoding: "utf8" });
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

test("the Stop hook under auto, with a step the session can take, blocks the end and names both the step and the skip", () => {
  const { repo } = openUnit();

  const said = stopHook(repo);

  assert.equal(said?.decision, "block", JSON.stringify(said));
  assert.match(said.reason, /status --action --skip '/);
  assert.match(said.reason, /never end the turn while anything can go on/i);
  assert.doesNotMatch(said.reason, /report it and end the turn/);
});

test("a wrong step skipped with nothing else left: the open unit is parked as pb's own park, nothing moves in git, and pb says the dead end", () => {
  const { repo } = openUnit();
  const head = git(repo.dir, "rev-parse", "HEAD");
  assert.equal(status(repo).nothingCanGoOn, false);

  const said = skip(repo, "the plan no longer has this unit");

  assert.equal(said.skipped?.why, "the plan no longer has this unit", JSON.stringify(said));
  const [id] = parkedIds(repo.dir);
  assert.ok(id, "the open unit was set aside");
  assert.equal(entryOf(repo.dir, id).hold, undefined, "no hold only the human lifts");
  assert.equal(entryOf(repo.dir, id).held, true, "pb's own set-aside, taken up again once its inputs move");
  assert.match(said.action, /end the turn/);
  assert.equal(said.humanHolds, true);
  assert.equal(git(repo.dir, "rev-parse", "HEAD"), head);
  assert.equal(git(repo.dir, "rev-parse", "refs/heads/feat/x"), head, "the unit's branch stays");
  const skips = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "skips.json"), "utf8"));
  assert.equal(skips.length, 1);
  assert.match(skips[0].key, /^open-unit:T1a:[0-9a-f]{16}$/);
});

// Rule 0: a publish refusal only the human lifts holds the publish, not a code run's step, so that step can be skipped;
// the refusal goes with the unit set aside, and still holds its publish there.
test("a publish safety refusal holds only the publish: a code run's step skipped sets the unit aside with the refusal", () => {
  const { repo } = openUnit();
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "human-wait.json"), JSON.stringify({ verb: "publish", message: "the diff holds what looks like a secret", lines: ["!x/pb human leak"], actions: [{ label: "Review it", argv: ["leak"] }], at: new Date().toISOString() }));
  const head = git(repo.dir, "rev-parse", "HEAD");

  const said = skip(repo, "pb is wrong about the order");

  const [id] = parkedIds(repo.dir);
  assert.equal(said.skipped?.set?.kind, "open-unit", JSON.stringify(said));
  assert.doesNotMatch(said.action, /Run \S+ publish\b/);
  assert.ok(existsSync(join(repo.dir, ".pairingbuddy", "parked", id, ".pairingbuddy", "run", "human-wait.json")), "the refusal goes with the unit");
  assert.equal(git(repo.dir, "rev-parse", "HEAD"), head);
});

// ---------- a parked unit and the plan's next unit, no unit open ----------

const PLAN = "docs/plan.md";
const planWith = (...units) => ["# Plan", "", "## Tasks", "", "### Tracer 1: Data", "", ...units.flatMap((unit) => [`#### PR: ${unit}`, "", `- [ ] **Task ${unit}**`, "", `  Build ${unit}.`, ""])].join("\n");

const parkedAndPlan = builtOnce(() => {
  const repo = makeRepo({ openTask: false });
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  ignorePlan(repo.dir, PLAN);
  ignorePlan(repo.dir, ".pairingbuddy/test-config.json");
  writeFileSync(join(repo.dir, PLAN), planWith("Old", "Next"));
  const head = git(repo.dir, "rev-parse", "HEAD");
  git(repo.dir, "branch", "old");
  const id = "001-old";
  const dir = join(repo.dir, ".pairingbuddy", "parked", id);
  mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", ".gitignore"), "*\n");
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "Old", plan: PLAN, branch: "old", base: "main", tasks: [] }));
  writeFileSync(join(dir, "parked.json"), JSON.stringify({ id, unit: "Old", plan: PLAN, branch: "old", base: "main", head, kind: "aside", why: null, place: 1 }));
  return { repo, id, head };
});

test("a wrong step skipped names the next one, and skipping again walks the rest until only the dead end is left", () => {
  const { repo, id, head } = parkedAndPlan();
  assert.match(status(repo).action, new RegExp(`unit switch ${id}\\b`));

  const first = skip(repo, "the human folded Old into Next");

  assert.equal(entryOf(repo.dir, id).hold, undefined, "no hold only the human lifts");
  assert.match(first.action, /plan next \S*docs\/plan\.md/, first.action);
  assert.doesNotMatch(first.action, /end the turn/);

  const second = skip(repo, "Next needs a design the plan does not have yet");

  assert.match(second.action, /end the turn/, second.action);
  assert.match(second.action, /Next/);
  assert.equal(git(repo.dir, "rev-parse", "refs/heads/old"), head, "no branch moved");
  const questions = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "plan-questions.json"), "utf8")).questions;
  assert.equal(questions.filter((q) => /skipped/.test(q.ambiguity ?? "")).length, 2, "each skip is a decision the human keeps or reverses");
});

// Progress rule 3: a step the session set aside ended on the inputs it was skipped on. On those inputs the picker never
// names it again, and once one moves (here pb's build) it is named again, as pb's own park is.
test("a parked unit the session skipped stays aside on the same inputs and is taken up again once pb's build changes", () => {
  const { repo, id } = parkedAndPlan();

  skip(repo, "widget needs the orders rework first", "build-1");

  assert.doesNotMatch(status(repo, "build-1").action, new RegExp(`unit switch ${id}\\b`), "not named again on the inputs it was skipped on");
  assert.match(status(repo, "build-2").action, new RegExp(`unit switch ${id}\\b`), "named again once pb changed");
});

// A skip recorded before this rule held the unit for the human for good (live: "held: skipped" under every later pb).
// It is a park like any other now: pb takes the unit up on its own.
test("a unit held by an older skip is no wait on the human: pb takes it up", () => {
  const { repo, id } = parkedAndPlan();
  const path = join(repo.dir, ".pairingbuddy", "parked", id, "parked.json");
  writeFileSync(path, JSON.stringify({ ...entryOf(repo.dir, id), hold: { reason: "skipped: its next task would be rework round 6 over the ceiling of 5", at: "2026-12-01T00:00:00.000Z", why: null }, why: "held: skipped: its next task would be rework round 6 over the ceiling of 5" }));

  assert.match(status(repo).action, new RegExp(`unit switch ${id}\\b`));
});

test("a plan unit the session skipped stays aside while the plan and the inputs read as they did, and comes back once pb's build changes", () => {
  const { repo } = parkedAndPlan();
  skip(repo, "widget waits on orders", "build-1");
  assert.match(status(repo, "build-1").action, /plan next/);

  skip(repo, "orders needs a design the plan does not have yet", "build-1");

  assert.doesNotMatch(status(repo, "build-1").action, /plan next/, "not named again on the same inputs");
  skip(repo, "widget still waits on orders", "build-2");
  assert.match(status(repo, "build-2").action, /plan next/, "named again once pb changed");
});
