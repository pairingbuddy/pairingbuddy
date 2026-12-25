// A parked unit whose plan no longer holds its unit (the human removed or renamed its heading) is orphaned: no route takes
// it up, and the plan's real next unit goes on. Under auto pb retires it itself; with a human present pb status names the
// one command that does (pb unit drop). Retiring moves the parked entry to .pairingbuddy/retired/, kept for the report,
// with why it went: its branch and commits stay as they are, nothing is deleted or pushed. A draft rework on a unit no plan
// holds does not block the plan's next unit either. Synthetic records, real temp repos.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { processStart } from "../../shared-node/owner-process.mjs";
import { recordSessionMode } from "../../shared-node/session-mode.mjs";
import { ROOT, builtOnce, env, ignorePlan, makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim, viewEnv } from "./gh-shim-fixture.mjs";

const SID = "session-orphan-1";
const LIVE = { v: 1, pid: process.pid, start: processStart(process.pid), host: hostname() };
const asSession = { CLAUDE_CODE_SESSION_ID: SID, PAIRINGBUDDY_GATE_POLICY: "" };
const recordAuto = (dir) => recordSessionMode(dir, { session_id: SID, permission_mode: "auto" }, { env: {}, process: LIVE });

const PLAN = "docs/plan.md";
const planWith = (...units) => ["# Plan", "", "## Tasks", "", "### Tracer 1: Data", "", ...units.flatMap((unit) => [`#### PR: ${unit}`, "", `- [ ] **Task ${unit}**`, "", `  Build ${unit}.`, ""])].join("\n");

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
const parkedDir = (dir, id) => join(dir, ".pairingbuddy", "parked", id);
const retiredDir = (dir, id) => join(dir, ".pairingbuddy", "retired", id);

// No unit open; "Old" parked aside on its own branch, its plan holding only the units given.
const fixture = builtOnce(({ units, entry = {} }) => {
  const repo = makeRepo({ openTask: false });
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  ignorePlan(repo.dir, PLAN);
  ignorePlan(repo.dir, ".pairingbuddy/test-config.json");
  writeFileSync(join(repo.dir, PLAN), planWith(...units));
  const head = git(repo.dir, "rev-parse", "HEAD");
  git(repo.dir, "branch", "old");
  const id = "001-old";
  const run = join(parkedDir(repo.dir, id), ".pairingbuddy", "run");
  mkdirSync(run, { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", ".gitignore"), "*\n");
  writeFileSync(join(run, "unit.json"), JSON.stringify({ unit: "Old", plan: PLAN, branch: "old", base: "main", tasks: [] }));
  writeFileSync(join(parkedDir(repo.dir, id), "parked.json"), JSON.stringify({ id, unit: "Old", plan: PLAN, branch: "old", base: "main", head, kind: "aside", why: null, place: 1, ...entry }));
  return { repo, head, id };
});

const status = (repo, env = asSession) => {
  const said = pbWithEnv(repo, env, "status", "--action", "--json");
  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  return JSON.parse(said.stdout);
};

// ---------- routes ----------

test("a parked unit its plan still holds is taken up as before", () => {
  const { repo, id } = fixture({ units: ["Old", "Next"] });

  assert.match(status(repo).action, new RegExp(`unit switch ${id}\\b`));
});

test("with a human present, a parked unit its plan lost is not taken up: the plan's next unit goes on, and status names pb unit drop", () => {
  const { repo, id } = fixture({ units: ["Next"] });

  const said = status(repo);

  assert.doesNotMatch(said.action, /unit switch/, said.action);
  assert.match(said.action, /plan next \S*docs\/plan\.md/, said.action);
  assert.match(said.action, new RegExp(`unit drop ${id}\\b`), said.action);
  assert.notEqual(said.humanHolds, true);
});

test("a renamed heading counts as gone: the parked unit is orphaned", () => {
  const { repo, id } = fixture({ units: ["Older", "Next"] });

  const said = status(repo);

  assert.doesNotMatch(said.action, /unit switch/, said.action);
  assert.match(said.action, new RegExp(`unit drop ${id}\\b`), said.action);
});

test("a renamed heading whose PR line names the unit's branch is the same unit: not orphaned", () => {
  const { repo, id } = fixture({ units: ["Next"] });
  writeFileSync(join(repo.dir, PLAN), planWith("Next").replace("#### PR: Next\n", "#### PR: Older\n\nPR: https://github.com/example/repo/pull/9 branch: old\n\n- [ ] **Task Older**\n\n#### PR: Next\n"));

  assert.match(status(repo).action, new RegExp(`unit switch ${id}\\b`));
});

test("a held parked unit its plan lost no longer holds the plan: it is not shown as waiting on the human", () => {
  const { repo } = fixture({ units: ["Next"], entry: { hold: { reason: "ask me", at: "2026-12-24T10:00:00.000Z", why: null }, why: "held: ask me" } });
  writeFileSync(join(repo.dir, PLAN), planWith("Next").replace("- [ ] **Task Next**", "- [x] **Task Next**"));

  const said = status(repo);

  assert.notEqual(said.humanHolds, true, said.action);
  assert.doesNotMatch(said.action, /pb-questions/, said.action);
});

test("under auto, status sends pb to retire the orphaned unit with its reason, before anything else", () => {
  const { repo, id } = fixture({ units: ["Next"] });
  recordAuto(repo.dir);

  const said = status(repo);

  assert.match(said.action, new RegExp(`unit drop ${id} 'its unit is no longer in the plan'`), said.action);
  assert.doesNotMatch(said.action, /unit switch/);
});

test("the Stop hook does not offer pb unit switch for an orphaned unit", () => {
  const { repo, id } = fixture({ units: ["Next"] });

  const ran = spawnSync(process.execPath, [join(ROOT, "hooks", "stop.mjs")], { input: JSON.stringify({ hook_event_name: "Stop", session_id: SID, cwd: repo.dir, permission_mode: "auto", stop_hook_active: false }), encoding: "utf8", env: env({ PAIRINGBUDDY_GATE_POLICY: "" }), timeout: 30_000 });

  assert.equal(ran.status, 0, ran.stderr);
  assert.doesNotMatch(ran.stdout, new RegExp(`unit switch ${id}`), ran.stdout);
  assert.match(ran.stdout, new RegExp(`unit drop ${id}`), ran.stdout);
});

// ---------- pb unit drop ----------

test("pb unit drop retires a parked unit: its entry moves to retired/ with why, its branch and commits stay", () => {
  const { repo, head, id } = fixture({ units: ["Next"] });

  const said = pbWithEnv(repo, asSession, "unit", "drop", "Old", "the plan no longer needs it");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  const out = JSON.parse(said.stdout);
  assert.equal(out.retired, id);
  assert.equal(existsSync(parkedDir(repo.dir, id)), false, "it left the parked queue");
  const kept = JSON.parse(readFileSync(join(retiredDir(repo.dir, id), "parked.json"), "utf8"));
  assert.equal(kept.unit, "Old");
  assert.equal(kept.retired.why, "the plan no longer needs it");
  assert.equal(kept.retired.by, "human");
  assert.ok(Number.isFinite(Date.parse(kept.retired.at)));
  assert.ok(existsSync(join(retiredDir(repo.dir, id), ".pairingbuddy", "run", "unit.json")), "its run folder is kept");
  assert.equal(git(repo.dir, "rev-parse", "refs/heads/old"), head, "its branch stays where it was");
  assert.doesNotMatch(status(repo).action, /Old|unit drop/);
});

test("under auto, pb unit drop records the decision as pb's", () => {
  const { repo, id } = fixture({ units: ["Next"] });
  recordAuto(repo.dir);

  const said = pbWithEnv(repo, asSession, "unit", "drop", id, "its unit is no longer in the plan");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  const kept = JSON.parse(readFileSync(join(retiredDir(repo.dir, id), "parked.json"), "utf8"));
  assert.equal(kept.retired.by, "pb");
  assert.equal(kept.retired.why, "its unit is no longer in the plan");
});

test("pb unit drop needs a unit and why", () => {
  const { repo } = fixture({ units: ["Next"] });

  assert.notEqual(pbWithEnv(repo, asSession, "unit", "drop", "Old").code, 0);
  assert.notEqual(pbWithEnv(repo, asSession, "unit", "drop").code, 0);
});

test("pb unit drop refuses a name no parked unit answers to", () => {
  const { repo } = fixture({ units: ["Next"] });

  const said = pbWithEnv(repo, asSession, "unit", "drop", "Nothing", "why");

  assert.notEqual(said.code, 0);
  assert.match(`${said.stderr}${said.stdout}`, /Nothing was touched/);
});

test("pb unit drop refuses a unit with an open pull request that is not a draft, and names why", () => {
  const { repo, id } = fixture({ units: ["Next"], entry: { pr: { url: "https://github.com/example/repo/pull/7" } } });
  const shim = installGhShim();

  const said = pbWithEnv(repo, { ...asSession, ...shim.env(viewEnv({ head: "old", state: "OPEN", isDraft: false })) }, "unit", "drop", id, "why");

  assert.notEqual(said.code, 0);
  assert.match(`${said.stderr}${said.stdout}`, /open pull request .*not a draft/);
  assert.ok(existsSync(parkedDir(repo.dir, id)), "it stays parked");
});

test("pb unit drop retires a unit whose pull request is a draft", () => {
  const { repo, id } = fixture({ units: ["Next"], entry: { pr: { url: "https://github.com/example/repo/pull/7" } } });
  const shim = installGhShim();

  const said = pbWithEnv(repo, { ...asSession, ...shim.env(viewEnv({ head: "old", state: "OPEN", isDraft: true })) }, "unit", "drop", id, "why");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  assert.ok(existsSync(retiredDir(repo.dir, id)));
});

test("pb unit drop refuses the open unit while a run is open in it", () => {
  const repo = makeRepo();
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "Open", branch: "main", base: "main", tasks: [] }));

  const said = pbWithEnv(repo, asSession, "unit", "drop", "Open", "why");

  assert.notEqual(said.code, 0);
  assert.match(`${said.stderr}${said.stdout}`, /run is open/);
});

// ---------- the family: a draft rework on a unit no plan holds ----------

test("a draft rework on a unit no plan holds does not block the plan's next unit", () => {
  const repo = makeRepo({ openTask: false });
  const store = join(repo.dir, ".pairingbuddy", "plans", "p1");
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, "plan.md"), planWith("Next"));
  writeFileSync(join(store, "plan.json"), JSON.stringify({ title: "P1", plan: ".pairingbuddy/plans/p1/plan.md" }));
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "drafts.json"), JSON.stringify({ drafts: [{ unit: "Gone", url: "https://github.com/example/repo/pull/5", branch: "gone", rework: "rename it" }] }));

  assert.doesNotMatch(status(repo).action, /rework the draft/);
});

test("a draft rework on a unit its plan holds still routes to the rework", () => {
  const repo = makeRepo({ openTask: false });
  const store = join(repo.dir, ".pairingbuddy", "plans", "p1");
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, "plan.md"), planWith("Gone", "Next"));
  writeFileSync(join(store, "plan.json"), JSON.stringify({ title: "P1", plan: ".pairingbuddy/plans/p1/plan.md" }));
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "drafts.json"), JSON.stringify({ drafts: [{ unit: "Gone", url: "https://github.com/example/repo/pull/5", branch: "gone", rework: "rename it" }] }));

  assert.match(status(repo).action, /rework the draft/);
});
