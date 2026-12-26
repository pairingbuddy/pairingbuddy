// Scenario: the pb build on disk moves while a session runs (the plugin checkout was updated onto a fix). The Stop hook
// must not force the session on with the old pb: a stage the new build would skip can cost a quarter of an hour. Where it
// would block with the next step, it lets the turn end and tells the human to restart, once per new build; every later
// stop on a build that still differs lets the turn end too, so nothing pushes the session on before the restart. Self-host: the project is pb's own repo and the unit's base holds pb code the running build lacks, so the human
// is told which commit to move the pinned copy to, once per commit.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { RESTART_FIX } from "../../shared-node/build-drift.mjs";
import { pbBuild } from "../../shared-node/pb-build.mjs";
import { pbUpdatedWords, selfHostWords } from "../../shared-node/pb-updated.mjs";
import { readDriftMarker } from "../../shared-node/session-build.mjs";
import { sha256 } from "./tap-fixture.mjs";

const OLD = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEW = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const NEWER = "3333333ccccccccccccccccccccccccccccccccc";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const PB_NAME = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "plugin.json"), "utf8")).name;
const CONFIG_TEXT = '{"runners":{}}\n';
const DONE_TDD = { name: "code-tdd", status: "done", runId: "wf_tdd", attempt: 1, startedAt: "2026-12-14T09:00:00.000Z" };

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } }).trim();

function commitFile(dir, path, text) {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", `change ${path}`);
  return git(dir, "rev-parse", "HEAD");
}

let sessions = 0;
// A unit with a run whose next step is the next stage, owned by its own session. seed: files committed first, so a
// self-host repo can hold pb's plugin manifest. unit: fields over the unit record.
function makeRepo({ seed = {}, unit = {} } = {}) {
  sessions += 1;
  const session = `pb-updated-${sessions}`;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "stop-pb-updated-")));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "feat/x");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "src.mjs"), "seed\n");
  for (const [path, text] of Object.entries(seed)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  const writeUnit = (over) => writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", branch: "feat/x", base: "main", baseSha: git(dir, "rev-parse", "HEAD"), tasks: [], commits: [], ...over }));
  writeUnit(unit);
  writeLedger(join(taskDir, "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: session, lastSeen: new Date().toISOString() }, task: "Task 9: Rounding", plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" }, tree: { at: {} },
    stage: DONE_TDD, stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, DONE_TDD], gates: { "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null,
  });
  return { dir, session, writeUnit };
}

const envOn = (build) => {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, ...env } = process.env;
  return { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", PB_BUILD: build };
};

function hook(name, repo, payload, build) {
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", name)], { cwd: repo.dir, env: envOn(build), input: JSON.stringify({ cwd: repo.dir, session_id: repo.session, permission_mode: "auto", ...payload }), encoding: "utf8" });
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

const startOn = (repo, build, payload = {}) => hook("session-start.mjs", repo, { hook_event_name: "SessionStart", source: "startup", ...payload }, build);
const stopOn = (repo, build, payload = {}) => hook("stop.mjs", repo, { hook_event_name: "Stop", stop_hook_active: false, ...payload }, build);

// ---------- the words ----------

test("the update words name both builds short and the shared restart line", () => {
  assert.equal(pbUpdatedWords({ from: OLD, to: NEW }), `pb was updated (1111111 → 2222222). ${RESTART_FIX}`);
});

test("the self-host words name the commit to move the pinned copy to", () => {
  const words = selfHostWords({ from: OLD, to: NEW });
  assert.match(words, /^pb's own repo has pb changes the running pb \(1111111\) lacks: move the pinned copy to 2222222\. /);
  assert.ok(words.endsWith(RESTART_FIX), words);
});

// ---------- the build on disk moved ----------

test("on the build the session loaded, the Stop hook under auto blocks with the next step, as before", () => {
  const repo = makeRepo();
  startOn(repo, OLD);

  const told = stopOn(repo, OLD);

  assert.equal(told?.decision, "block", JSON.stringify(told));
});

test("a build on disk newer than the session's lets the turn end and tells the human to restart", () => {
  const repo = makeRepo();
  startOn(repo, OLD);

  const told = stopOn(repo, NEW);

  assert.equal(told?.decision, undefined, JSON.stringify(told));
  assert.equal(told?.systemMessage, pbUpdatedWords({ from: OLD, to: NEW }));
});

test("the update is told once per new build, and every later stop on it lets the turn end quietly", () => {
  const repo = makeRepo();
  startOn(repo, OLD);
  stopOn(repo, NEW);

  const again = stopOn(repo, NEW);

  assert.equal(again?.decision, undefined, JSON.stringify(again));
  assert.equal(again?.systemMessage, undefined);
});

test("a further build is a new update and is told again", () => {
  const repo = makeRepo();
  startOn(repo, OLD);
  stopOn(repo, NEW);
  stopOn(repo, NEW);

  const told = stopOn(repo, NEWER);

  assert.equal(told?.systemMessage, pbUpdatedWords({ from: OLD, to: NEWER }));
});

test("after a restart on the new build the hook blocks with the next step, with no update told", () => {
  const repo = makeRepo();
  startOn(repo, OLD);
  startOn(repo, NEW, { source: "resume" });

  const told = stopOn(repo, NEW);

  assert.equal(told?.decision, "block", JSON.stringify(told));
});

test("a session with a human is told the update instead of the next step too", () => {
  const repo = makeRepo();
  startOn(repo, OLD, { permission_mode: "default" });

  const told = stopOn(repo, NEW, { permission_mode: "default" });

  assert.equal(told?.decision, undefined, JSON.stringify(told));
  assert.equal(told?.systemMessage, pbUpdatedWords({ from: OLD, to: NEW }));
});

test("a session whose build pb never recorded is not judged: the hook blocks as before", () => {
  const repo = makeRepo();

  const told = stopOn(repo, NEW);

  assert.equal(told?.decision, "block", JSON.stringify(told));
});

// ---------- the marker the views read ----------
// The mod, the band and the pane say the restart from .pairingbuddy/pb-changed.json alone. A session idle or waiting on the
// human makes no gate or status call, so the Stop hook is the only surface that sees the drift: it leaves the same marker.

test("a drift the Stop hook sees leaves the marker the views read, with no gate or status call", () => {
  const repo = makeRepo();
  startOn(repo, OLD, { permission_mode: "default" });

  stopOn(repo, NEW, { permission_mode: "default" });

  assert.deepEqual({ ...readDriftMarker(repo.dir), at: undefined }, { sessionId: repo.session, from: OLD, to: NEW, at: undefined });
});

test("a later stop on the same drift keeps the marker, and a restart on the new build clears it", () => {
  const repo = makeRepo();
  startOn(repo, OLD);
  stopOn(repo, NEW);
  stopOn(repo, NEW);
  assert.equal(readDriftMarker(repo.dir)?.to, NEW);

  startOn(repo, NEW, { source: "resume" });

  assert.equal(readDriftMarker(repo.dir), null);
});

test("a stop on the build the session loaded leaves no marker", () => {
  const repo = makeRepo();
  startOn(repo, OLD);

  stopOn(repo, OLD);

  assert.equal(readDriftMarker(repo.dir), null);
});

// ---------- self-host: the project is pb's own repo ----------

const MANIFEST = { ".claude-plugin/plugin.json": `${JSON.stringify({ name: PB_NAME })}\n` };

// pb's own repo at the running build, then the unit's base moved on by one commit touching path.
function selfHostRepo({ path = "hooks/fix.mjs", name = PB_NAME, unit = {} } = {}) {
  const repo = makeRepo({ seed: { ".claude-plugin/plugin.json": `${JSON.stringify({ name })}\n` } });
  const running = git(repo.dir, "rev-parse", "HEAD");
  const base = commitFile(repo.dir, path, "fixed\n");
  repo.writeUnit({ baseSha: base, ...unit });
  startOn(repo, running);
  return { repo, running, base };
}

test("self-host: a unit base with pb code the running build lacks ends the turn and names the commit to move to", () => {
  const { repo, running, base } = selfHostRepo();

  const told = stopOn(repo, running);

  assert.equal(told?.decision, undefined, JSON.stringify(told));
  assert.equal(told?.systemMessage, selfHostWords({ from: running, to: base }));
});

test("self-host: told once per base commit", () => {
  const { repo, running } = selfHostRepo();
  stopOn(repo, running);

  const again = stopOn(repo, running);

  assert.equal(again?.decision, "block", JSON.stringify(again));
});

test("self-host: a base that moved on with no pb code is not told", () => {
  const { repo, running } = selfHostRepo({ path: "docs/notes.txt" });

  assert.equal(stopOn(repo, running)?.decision, "block");
});

test("self-host: another plugin's repo is not pb's own", () => {
  const { repo, running } = selfHostRepo({ name: "some-other-plugin" });

  assert.equal(stopOn(repo, running)?.decision, "block");
});

test("self-host: a stacked unit's base is the plan's own work, not a fix to pb", () => {
  const { repo, running } = selfHostRepo({ unit: { stackedOn: { unit: "T0a" } } });

  assert.equal(stopOn(repo, running)?.decision, "block");
});

test("self-host: a running build the repo does not hold is not judged", () => {
  const repo = makeRepo({ seed: MANIFEST });
  commitFile(repo.dir, "hooks/fix.mjs", "fixed\n");
  repo.writeUnit({ baseSha: git(repo.dir, "rev-parse", "HEAD") });
  startOn(repo, OLD);

  assert.equal(stopOn(repo, OLD)?.decision, "block");
});

test("self-host: pb code the unit's base holds is no drift, so the Stop hook leaves no marker", () => {
  const { repo, running } = selfHostRepo();

  stopOn(repo, running);

  assert.equal(readDriftMarker(repo.dir), null);
});

test("self-host: a move of the loaded pinned copy is a drift, and leaves the marker", () => {
  const { repo, running } = selfHostRepo();

  stopOn(repo, NEW);

  assert.equal(readDriftMarker(repo.dir)?.from, running);
  assert.equal(readDriftMarker(repo.dir)?.to, NEW);
});

test("self-host: edits to pb source in a worktree leave the pinned copy's build as it was; only a move of the copy changes it", () => {
  const pinned = realpathSync(mkdtempSync(join(tmpdir(), "pb-pinned-")));
  const worktree = `${pinned}-worktree`;
  tempDirs.push(pinned, worktree);
  git(pinned, "init", "-q", "-b", "main");
  commitFile(pinned, "hooks/stop.mjs", "one\n");
  git(pinned, "worktree", "add", "-q", "-b", "feat/pb", worktree);
  const { PB_BUILD: saved } = process.env;
  delete process.env.PB_BUILD;
  try {
    const loaded = pbBuild(pinned);

    writeFileSync(join(worktree, "hooks", "stop.mjs"), "edited\n");
    assert.equal(pbBuild(pinned), loaded, "an uncommitted edit in the worktree");
    commitFile(worktree, "hooks/stop.mjs", "committed\n");
    assert.equal(pbBuild(pinned), loaded, "a commit in the worktree");

    git(pinned, "merge", "-q", "feat/pb");
    assert.notEqual(pbBuild(pinned), loaded, "the pinned copy moved");
  } finally {
    if (saved !== undefined) process.env.PB_BUILD = saved;
  }
});
