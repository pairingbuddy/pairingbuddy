// The soak test: whole tasks, run stage after stage against the real pb CLI and the built stages, with stand-in agents
// that make the mistakes real agents make (a file they forget to list, a shared fixture they rewrite, an older test they
// change too early, a stub left behind, a crash, a flaky test). Each task must end done and correct, or at a decision that
// is the human's to make: never at a stop pb's own process raised. Every case replays a live stop of pb's own build
// (2026-12-01 to 2026-12-09), which strict checks inside the steps turned into a stop; pb is strict only at the edges now
// (docs/design/strict-at-the-edges.md).
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { SAFETY_NET_SCRIPT, gateStart, pb } from "./built-then-broken.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { CANNOT_GO_ON_STOPS, DECISION_STOPS } from "../../shared-node/stop-codes.mjs";

after(removeTempDirs);

const SCRIPTS = {
  "code-tdd": STAGE_SCRIPT,
  "code-safety-net": SAFETY_NET_SCRIPT,
  "code-refactor-scope": join(ROOT, "workflows", "code-refactor-scope.js"),
  "code-refactor-apply": join(ROOT, "workflows", "code-refactor-apply.js"),
};
const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const dirty = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));
const GOOD_FIXTURE = "export const fixture = 'good fixture';\n";
const BROKEN_FIXTURE = "export const fixture = 'rewritten';\n";

// ---------- the repo ----------

// A repo with an older test outside the task (tests/b.mjs::older), which passes while src.mjs keeps its older line and the
// shared fixture is good; the task's tests t0 and t1 pass once their file holds the real test and src.mjs the change.
function soakRepo({ taskType = "bug_fix", outcomes = {}, setup = () => {} } = {}) {
  const repo = makeRepo({ taskType });
  repo.write("src.mjs", "seed\nkeeps older\n");
  repo.write("tests/fixture.mjs", GOOD_FIXTURE);
  repo.write("tests/b.mjs", 'import { fixture } from "./fixture.mjs";\ntest("older", () => {});\n');
  setup(repo);
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "older code and tests");
  repo.soakOutcomes = (more = {}) => repo.outcomes({
    marks: true,
    byContent: { t0: ["the change"], t1: ["the change"] },
    ...more,
    needsFiles: { "tests/b.mjs::older": [["src.mjs", "keeps older"], ["tests/fixture.mjs", "good fixture"]], ...(more.needsFiles ?? {}) },
  });
  repo.soakOutcomes(outcomes);
  // Nobody answers: the run goes on under auto, as an unattended build does.
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    tree: { at: {} },
    policy: { mode: "auto", source: "permission_mode" },
    stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages],
    gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } },
  }));
  return repo;
}

// The line a RED writes for its test, keeping the other tests of the file as they are.
function writeReal(repo, file, id) {
  let text = "";
  try {
    text = git(repo.dir, "show", `:${file}`);
  } catch {
    text = "";
  }
  const lines = (text === "" ? [] : text.split("\n")).filter((line) => line !== "" && line !== "seed");
  const kept = lines.filter((line) => line !== `placeholder ${id}` && line !== `real ${id}`);
  repo.write(file, `${[...kept, `real ${id}`].sort().join("\n")}\n`);
}

// ---------- the agents ----------

// Agents that do their job, unless a hook for their role says otherwise (a hook returning undefined leaves the default).
// tries counts each role's calls per test, so a hook can misbehave on the first tries only.
function stand(repo, hooks = {}) {
  const tries = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    const hooked = hooks[role]?.(id, tries[name], prompt);
    if (hooked !== undefined) return hooked;
    if (role === "create-test-placeholders") {
      const now = git(repo.dir, "show", "HEAD:tests/a.mjs");
      if (!now.includes(" t0")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests" && id !== "-") {
      writeReal(repo, "tests/a.mjs", id);
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code" && id !== "-") {
      repo.write("src.mjs", "the change\nkeeps older\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    // A mend of a red suite: the code side puts the shared fixture back; the test side lists new test files.
    if (role === "implement-code") {
      repo.write("tests/fixture.mjs", GOOD_FIXTURE);
      return { commit_subject: "mend: the fixture checks what it checked", files_changed: ["tests/fixture.mjs"] };
    }
    if (role === "implement-tests") return { commit_subject: "mend: nothing on the test side", files_changed: [], ambiguity: "nothing to mend here" };
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    if (role === "update-documentation") return { ambiguity: "", notes: "", commit_subject: "docs: nothing", files_changed: [], no_change_reason: "no doc names this" };
    if (role === "scope-refactoring") return { notes: "", code_issues: [{ file: "src.mjs", issue_type: "rename", description: "name the seed line", suggestion: "call it renamed" }], test_issues: [] };
    if (role === "refactor-code") {
      repo.write("src.mjs", "renamed\nkeeps older\n");
      return { commit_subject: "refactor: name the seed line", files_changed: ["src.mjs"], approach: "rename", notes: "" };
    }
    throw new Error(`unexpected agent ${role} ${key}`);
  };
  return { act, tries };
}

// ---------- driving a whole task ----------

const START = /pairingbuddy:(\S+) by name with the args \{"attempt":(\d+)/;

// Runs the task the way the session does: the stage pb names, through the real gate, then the next, until the task can
// end, a gate needs the human, or the run stops. Returns how it ended.
async function drive(repo, act, { first = "code-tdd" } = {}) {
  const agent = agents(repo, act);
  await runScript(SCRIPTS[first], { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent });
  for (let step = 0; step < 16; step += 1) {
    const ledger = repo.ledger();
    if (ledger.stop !== null) return { stop: ledger.stop };
    const { action } = pb(repo, "status", "--action");
    const start = START.exec(action);
    if (start !== null) {
      const [, name, attemptText] = start;
      const attempt = Number(attemptText);
      const started = gateStart(repo, name, attempt);
      assert.equal(started.decision, "allow", `the gate starts ${name}: ${started.text}`);
      updateLedger(ledgerPathOf(repo), (current) => ({ ...current, stage: { ...current.stage, runId: `wf_${name}_${attempt}` } }));
      await runScript(SCRIPTS[name], { args: { attempt, pluginRoot: ROOT, task: { description: "the change" } }, agent });
      continue;
    }
    if (/is due\. Run .*gate eval/.test(action)) {
      const evaluated = pb(repo, "gate", "eval");
      if (evaluated.result === "needs-human") return { decision: evaluated };
      continue;
    }
    if (/Run .*task end/.test(action)) return { done: true };
    return { action };
  }
  throw new Error("the task never ended");
}

// The end a well-run task reaches: nothing stopped, the task can end, the full suite is green, nothing is left behind.
function assertDone(repo, ended) {
  assert.ok(ended.done, `the task ends done: ${JSON.stringify(ended).slice(0, 1200)} advice: ${JSON.stringify(repo.ledger().advice ?? []).slice(0, 3000)}`);
  assert.equal(pb(repo, "test", "--full").passed, true, "the full suite is green at the end");
  assert.deepEqual(dirty(repo), [], "nothing is left uncommitted");
}

// A stop is either the human's call (a decision at the edge) or pb unable to go on at all: a stop from pb's own process
// inside a step is never one of them.
function assertDecision(ended, code) {
  const stop = ended.stop;
  assert.ok(stop !== undefined, `the run waits on the human: ${JSON.stringify(ended).slice(0, 600)}`);
  assert.ok(DECISION_STOPS.includes(stop.code), `${stop.code} is a decision for the human: ${stop.reason}`);
  assert.equal(stop.code, code);
  assert.ok(Array.isArray(stop.options) && stop.options.length > 0, "the stop says what the human can do");
}

// ---------- the cases ----------

const CASES = [
  {
    name: "a task whose agents do their job",
    hooks: () => ({}),
  },
  {
    // Task 115d (2026-12-01) and Task 115d2 (2026-12-05): a step that changes a file and does not list it.
    name: "a GREEN that also writes a file it never lists",
    hooks: (repo) => ({
      "implement-code": (id) => {
        if (id === "-") return undefined;
        repo.write("src.mjs", "the change\nkeeps older\n");
        repo.write("scratch.mjs", "export const scratch = 1;\n");
        return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
      },
    }),
  },
  {
    // Task 115d2 (2026-12-03): a RED that rewrote the shared fixture, breaking about 30 tests outside the task.
    name: "a RED that rewrites a shared fixture and breaks an older test outside the task",
    hooks: (repo) => ({
      "implement-tests": (id) => {
        if (id !== "t0") return undefined;
        writeReal(repo, "tests/a.mjs", id);
        repo.write("tests/fixture.mjs", BROKEN_FIXTURE);
        return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs", "tests/fixture.mjs"] };
      },
    }),
  },
  {
    // Task 115d2 (2026-12-07): the placeholders step put a test in a new file the repo's suite list does not name.
    name: "placeholders that put a test in a new file the suite list does not name",
    setup: (repo) => {
      repo.write("tests/registry.mjs", 'import { readdirSync } from "node:fs";\ntest("every_file_listed", () => readdirSync("tests"));\n');
      repo.write("tests/registry.txt", "tests/a.mjs\ntests/b.mjs\ntests/fixture.mjs\ntests/registry.mjs\n");
    },
    outcomes: { registry: { test: "tests/registry.mjs::every_file_listed", dir: "tests", list: "tests/registry.txt" }, inFile: { t1: "tests/c.mjs" } },
    hooks: (repo) => ({
      "create-test-placeholders": () => {
        repo.write("tests/a.mjs", "placeholder t0\n");
        repo.write("tests/c.mjs", "placeholder t1\n");
        return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs", "tests/c.mjs"], tests: [row("t0"), { ...row("t1"), test_file: "tests/c.mjs" }] };
      },
      "implement-tests": (id) => {
        if (id === "-") {
          repo.write("tests/registry.txt", "tests/a.mjs\ntests/b.mjs\ntests/c.mjs\ntests/fixture.mjs\ntests/registry.mjs\n");
          return { commit_subject: "mend: list the new test file", files_changed: ["tests/registry.txt"] };
        }
        writeReal(repo, id === "t1" ? "tests/c.mjs" : "tests/a.mjs", id);
        return { commit_subject: `cover ${id}`, files_changed: [id === "t1" ? "tests/c.mjs" : "tests/a.mjs"] };
      },
    }),
  },
  {
    // Rework 1 in T11w (2026-12-08): the task changes an older test, and the RED of another test rewrites it first.
    name: "a rework whose RED for a new test also rewrites the older test the task changes",
    setup: (repo) => repo.write("tests/old.mjs", 'test("old", () => {\nreal old v1\n});\n'),
    outcomes: { versions: { "tests/old.mjs::old": { "real old v1": [], "real old v2": ["the change"] } } },
    hooks: (repo) => {
      const older = { test_id: "old-updated", test_case_id: "old-updated", scenario_id: "s1", runner_id: "fake", test_file: "tests/old.mjs", test_function: "old", existing: true };
      return {
        "create-test-placeholders": () => {
          const now = git(repo.dir, "show", "HEAD:tests/a.mjs");
          if (!now.includes(" t0")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
          return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1"), older] };
        },
        "implement-tests": (id) => {
          if (id === "old-updated") {
            repo.write("tests/old.mjs", 'test("old", () => {\nreal old v2\n});\n');
            return { commit_subject: "the older test expects the change", files_changed: ["tests/old.mjs"] };
          }
          if (id !== "t0") return undefined;
          writeReal(repo, "tests/a.mjs", id);
          repo.write("tests/old.mjs", 'test("old", () => {\nreal old v2\n});\n');
          return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "tests/old.mjs"] };
        },
      };
    },
    scenarios: [{ test_case_id: "old-updated", description: "The older test old expects the change" }, { test_case_id: "t0", description: "t0" }, { test_case_id: "t1", description: "t1" }],
  },
  {
    // A GREEN whose agent misses on every try of the first round: the test is left for the build's end, not stopped on.
    name: "a GREEN refused on every try of its first round, which lands when the build's end rebuilds it",
    hooks: (repo) => {
      let rounds = 0;
      return {
        "implement-code": (id) => {
          if (id !== "t0") return undefined;
          rounds += 1;
          repo.write("src.mjs", rounds <= 3 ? `msg: try ${rounds}\nkeeps older\n` : "the change\nkeeps older\n");
          return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
        },
      };
    },
  },
  {
    name: "agents that crash (come back with nothing) on their first try",
    hooks: () => ({
      "implement-tests": (id, tries) => (tries === 1 && id !== "-" ? null : undefined),
      "implement-code": (id, tries) => (tries === 1 && id !== "-" ? null : undefined),
    }),
  },
  {
    // A test outside the task that fails on one run and passes on the next, on the same code.
    name: "a flaky test outside the task",
    outcomes: { flips: ["tests/b.mjs::flaky"] },
    hooks: () => ({}),
  },
  {
    // Task 115d2 (2026-12-07): a RED whose test file does not load fails for the wrong reason.
    name: "a RED whose test file does not load on its first try",
    hooks: (repo) => ({
      "implement-tests": (id, tries) => {
        if (id !== "t0" || tries > 1) return undefined;
        repo.write("tests/a.mjs", "real t0 BROKEN\nplaceholder t1\n");
        return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
      },
    }),
  },
  {
    // 2026-12-07: a runner whose output never names its tests stopped the run as a config problem.
    name: "a runner whose output never names a test",
    outcomes: { quiet: true },
    hooks: () => ({}),
  },
  {
    // 2026-12-05: pb's call of one test failed where the test's file runs fine; the run stopped as pb's own check.
    name: "pb's call of a single test failing while its file runs fine",
    outcomes: { selectedExit: 3 },
    hooks: () => ({}),
  },
  {
    // A test no code can make pass: the build's end is the human's decision, with what was tried.
    name: "a test no code can make pass",
    outcomes: { byContent: { t0: ["the change"], t1: ["the change", "never written"] } },
    hooks: () => ({}),
    decision: "tests-not-built",
  },
];

for (const { name, hooks, setup, outcomes, scenarios, decision } of CASES) {
  test(`soak: ${name}`, async () => {
    const repo = soakRepo({ outcomes, setup: (r) => setup?.(r) });
    if (scenarios !== undefined) repo.artifact("code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", { scenarios: [{ scenario_id: "s1", description: "the change", test_cases: scenarios }], family: [], family_none_reason: "no other place shares the mechanism" });
    const ended = await drive(repo, stand(repo, hooks(repo)).act);
    if (decision === undefined) assertDone(repo, ended);
    else assertDecision(ended, decision);
  });
}

// Task 115d (2026-12-01): a new test file's suite listing left uncommitted made the session commit it by hand, and that
// commit then sat outside every task. The RED that makes the file lists the registry with it, so both land in one commit
// of the task and the task ends with nothing to commit by hand.
test("soak: a RED in a new test file commits the suite listing with the test", async () => {
  const repo = soakRepo({
    setup: (r) => {
      r.write("tests/registry.mjs", 'import { readdirSync } from "node:fs";\ntest("every_file_listed", () => readdirSync("tests"));\n');
      r.write("tests/registry.txt", "tests/a.mjs\ntests/b.mjs\ntests/fixture.mjs\ntests/registry.mjs\n");
    },
    outcomes: { registry: { test: "tests/registry.mjs::every_file_listed", dir: "tests", list: "tests/registry.txt" }, inFile: { t1: "tests/c.mjs" } },
  });
  const s = stand(repo, {
    "create-test-placeholders": () => {
      repo.write("tests/a.mjs", "placeholder t0\n");
      repo.write("tests/c.mjs", "placeholder t1\n");
      repo.write("tests/registry.txt", "tests/a.mjs\ntests/b.mjs\ntests/c.mjs\ntests/fixture.mjs\ntests/registry.mjs\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs", "tests/c.mjs", "tests/registry.txt"], tests: [row("t0"), { ...row("t1"), test_file: "tests/c.mjs" }] };
    },
    "implement-tests": (id) => {
      if (id === "-") return undefined;
      writeReal(repo, id === "t1" ? "tests/c.mjs" : "tests/a.mjs", id);
      return { commit_subject: `cover ${id}`, files_changed: [id === "t1" ? "tests/c.mjs" : "tests/a.mjs"] };
    },
  });
  const ended = await drive(repo, s.act);
  assertDone(repo, ended);
  const listedIn = git(repo.dir, "log", "--format=%H", "--", "tests/registry.txt").split("\n").filter(Boolean);
  const madeIn = git(repo.dir, "log", "--format=%H", "--diff-filter=A", "--", "tests/c.mjs").split("\n").filter(Boolean);
  assert.ok(madeIn.length === 1 && listedIn.includes(madeIn[0]), "the listing lands in the commit that makes the test file");
  const commits = new Set(repo.ledger().commits);
  for (const sha of listedIn.filter((sha) => sha !== listedIn.at(-1))) assert.ok(commits.has(sha), `the listing commit ${sha.slice(0, 7)} is the task's`);
});

// ---------- a new feature: the per-cycle refactor too ----------

test("soak: a new feature whose cycle refactor keeps breaking a test is left as is, and the task ends", async () => {
  const repo = soakRepo({ taskType: "new_feature" });
  const finding = { rule: "R", severity: "medium", kind: "fix-here", focus: "code-quality", title: "Name the change", claim: "the change line has no name", where: "src.mjs:1" };
  const s = stand(repo, {
    lens: (item) => (item === "t0" ? { ambiguity: null, not_checked: null, findings: [finding] } : undefined),
    refuter: () => ({ verdict: "survives", reason: "it shows", not_checked: null }),
    "refactor-code": () => {
      repo.write("src.mjs", "the renamed change\n");
      return { commit_subject: "refactor: name it", files_changed: ["src.mjs"], approach: "rename", notes: "" };
    },
  });
  const ended = await drive(repo, s.act);
  assertDone(repo, ended);
});

// ---------- refactoring ----------

function refactoringRepo() {
  const repo = makeRepo({ taskType: "refactoring" });
  repo.write("src.mjs", "seed\nkeeps older\n");
  repo.write("tests/b.mjs", 'test("older", () => {});\n');
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "older code and tests");
  repo.outcomes({ marks: true, needsFiles: { "tests/b.mjs::older": [["src.mjs", "keeps older"]] } });
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    tree: { at: {} },
    policy: { mode: "auto", source: "permission_mode" },
    stage: { name: "code-refactor-scope", status: "active", runId: "wf_scope", attempt: 1, startedAt: null },
    stages: [{ name: "intake", status: "done", attempt: 1 }],
    gates: { "G:type": { source: "auto" } },
  }));
  return repo;
}

test("soak: a refactoring step that breaks a test on its first try, then lands", async () => {
  const repo = refactoringRepo();
  const s = stand(repo, {
    "refactor-code": (id, tries) => {
      repo.write("src.mjs", tries === 1 ? "renamed\n" : "renamed\nkeeps older\n");
      return { commit_subject: "refactor: name the seed line", files_changed: ["src.mjs"], approach: "rename", notes: "" };
    },
  });
  const ended = await drive(repo, s.act, { first: "code-refactor-scope" });
  assertDone(repo, ended);
  assert.match(git(repo.dir, "show", "HEAD:src.mjs"), /renamed/);
});

test("soak: a refactoring step refused on every try is left as is, and the task end asks the human", async () => {
  const repo = refactoringRepo();
  const s = stand(repo, {
    "refactor-code": () => {
      repo.write("src.mjs", "renamed\n");
      return { commit_subject: "refactor: name the seed line", files_changed: ["src.mjs"], approach: "rename", notes: "" };
    },
  });
  const ended = await drive(repo, s.act, { first: "code-refactor-scope" });
  assert.ok(ended.decision, `the task end asks the human: ${JSON.stringify(ended).slice(0, 800)}`);
  assert.match(ended.decision.reason, /left 1 refactoring step undone/);
  assert.deepEqual(dirty(repo), []);
  assert.equal(pb(repo, "test", "--full").passed, true);
});

test("every stop code is either a decision for the human or pb unable to go on, never both", async () => {
  const { STOP_CODES } = await import("../../shared-node/stop-codes.mjs");
  for (const code of STOP_CODES) assert.equal(Number(DECISION_STOPS.includes(code)) + Number(CANNOT_GO_ON_STOPS.includes(code)), 1, code);
});
