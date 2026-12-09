// Every stop pb can record in the build and the safety net, each with a step's edits left in the tree, then pb stage
// fail, then the next attempt with stand-ins that do their job: the stage must finish, with a clean tree and no new stop.
// Recovery paths were added one at a time (#126 refused tries, #138 docs edits, #140 unlisted changes), and their
// combination failed live (Task 115d2, 2026-12-05): a GREEN refused past its tries left its edits through pb stage fail,
// and the next attempt ended stopped "uncommitted" on them. Against the built stages and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { GOOD, SAFETY_NET_SCRIPT, builtThenBroken, pb, stageArgs, startNamed } from "./built-then-broken.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

after(removeTempDirs);

const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const status = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));
const commandsOf = (prompt) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(/^node \S+ /, ""));
const UNREAD = { cli_exit_code: 0, cli_output: "the runner said something else" };

// The runner relays pb's reply as the stand-in says: a reply of its own, a throw (the workflow dies), or pb's real one.
function withRunner(repo, act, runner) {
  const real = agents(repo, act);
  return async (prompt, opts) => {
    if (opts.agentType !== "pairingbuddy:runner") return real(prompt, opts);
    const reply = runner(commandsOf(prompt));
    if (reply === undefined) return real(prompt, opts);
    return { pb_key: opts.schema.properties.pb_key.enum[0], ...reply };
  };
}

// ---------- the build ----------

// A second runner whose test files use src.mjs and whose failing run exits 3 naming no test, as a runner pb calls wrongly
// does: pb's check of what a GREEN changed then fails on pb's side (check-failed). It passes while src.mjs keeps its line.
const ODD_RUNNER = `
import { readFileSync } from "node:fs";
process.exit(readFileSync("src.mjs", "utf8").includes("keeps older") ? 0 : 3);
`;
const ODD = { name: "other", command: "node other.mjs", test_directory: "other", file_pattern: "*.check.mjs", run_args: [], selector_template: ["{test_file}", "{test_function}"] };

// registry: a test lists tests/ and fails unless every file there is named in tests/registry.txt; t1 lives in tests/c.mjs.
const REGISTRY = { test: "tests/registry.mjs::every_file_listed", dir: "tests", list: "tests/registry.txt" };
const MOVED = { ...row("t1"), test_file: "tests/c.mjs" };

// An older test the task changes: "old" in tests/b.mjs passes as it was (v1), and once its RED changes it (v2) only with
// the change. The scenarios name it ("the older test old").
const OLD_TEST = (version) => `test("old", () => {\nreal old ${version}\n});\n`;
const OLD_ROW = { test_id: "old-updated", test_case_id: "old-updated", scenario_id: "s1", runner_id: "fake", test_file: "tests/b.mjs", test_function: "old", existing: true };

function buildRepo({ odd = false, registry = false, older = false } = {}) {
  const repo = makeRepo({ taskType: "bug_fix", ...(odd ? { runners: { other: ODD } } : {}) });
  repo.write("src.mjs", "seed\nkeeps older\n");
  if (older) {
    repo.write("tests/b.mjs", OLD_TEST("v1"));
    repo.artifact("code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", { scenarios: [{ scenario_id: "s1", description: "the change", test_cases: [{ test_case_id: "old-updated", description: "The older test old expects the change" }, { test_case_id: "t0", description: "t0" }, { test_case_id: "t1", description: "t1" }] }], family: [], family_none_reason: "no other place shares the mechanism" });
  }
  if (registry) {
    repo.write("tests/registry.mjs", 'import { readdirSync } from "node:fs";\ntest("every_file_listed", () => {\n  const files = readdirSync("tests");\n});\n');
    repo.write("tests/registry.txt", "tests/a.mjs\ntests/registry.mjs\n");
  }
  if (odd) {
    repo.write("other.mjs", ODD_RUNNER);
    mkdirSync(join(repo.dir, "other"));
    repo.write("other/x.check.mjs", 'import "../src.mjs";\ntest("older", () => {});\n');
  }
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "older code and tests");
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] }, ...(registry ? { marks: true, registry: REGISTRY, inFile: { t1: "tests/c.mjs" } } : {}), ...(older ? { marks: true, versions: { "tests/b.mjs::old": { "real old v1": [], "real old v2": ["the change"] } } } : {}) });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} }, stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } }));
  return repo;
}

function stand(repo, hooks = {}) {
  const tries = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    const hooked = hooks[role]?.(id, tries[name]);
    if (hooked !== undefined) return hooked;
    if (role === "create-test-placeholders") {
      if (!git(repo.dir, "show", "HEAD:tests/a.mjs").includes("t0")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\nkeeps older\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role} ${key}`);
  };
  return { act, tries };
}

// t0's GREEN writes its code and a helper, lists both, and its check never gets through: the edits stay in the tree.
const greenWithHelper = (repo, text = "the change\n") => ({
  "implement-code": (id, tries) => {
    if (id !== "t0") return undefined;
    repo.write("src.mjs", typeof text === "function" ? text(tries) : text);
    repo.write("helper.mjs", "export const help = 1;\n");
    return { commit_subject: "make t0 pass", files_changed: ["src.mjs", "helper.mjs"] };
  },
});
const isGreenOfT0 = (commands) => commands.some((line) => line.startsWith("checkpoint --step green --from code-tdd.implement-code.t0."));

// Each: how attempt 1 stops (with edits left), the stop code pb records (null: the workflow died with none), and what the
// human does before pb stage fail, when the stop asks them.
const BUILD_STOPS = [
  {
    kind: "a GREEN refused past its tries",
    code: "step-failed",
    first: (repo) => runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, stand(repo, greenWithHelper(repo, (tries) => `msg: try ${tries}\n`)).act) }),
  },
  {
    kind: "a reply from pb the stage can never read",
    code: "relay-unread",
    first: (repo) => runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: withRunner(repo, stand(repo, greenWithHelper(repo)).act, (commands) => (isGreenOfT0(commands) ? UNREAD : undefined)) }),
  },
  {
    kind: "pb's own check failing (a runner exit naming no test)",
    code: "check-failed",
    odd: true,
    first: (repo) => runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, stand(repo, greenWithHelper(repo, "the change\n")).act) }),
  },
  {
    kind: "a RED failing for the wrong reason (its file does not load) past its tries",
    code: "step-failed",
    first: (repo) => {
      const s = stand(repo, {
        "implement-tests": (id) => {
          if (id !== "t0") return undefined;
          repo.write("tests/a.mjs", "real t0 BROKEN\nplaceholder t1\n");
          repo.write("tests/helper.mjs", "export const help = 1;\n");
          return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "tests/helper.mjs"] };
        },
      });
      return runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, s.act) });
    },
  },
  {
    kind: "pb's call of the test alone failing at RED (check-failed)",
    code: "check-failed",
    first: (repo) => {
      repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] }, selectedExit: 3 });
      return runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, stand(repo).act) });
    },
    // The human mends the runner's config, as the stop's option says.
    human: (repo) => repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] } }),
  },
  {
    kind: "a runner that names no test (runner-names-no-test)",
    code: "runner-names-no-test",
    first: (repo) => {
      repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] }, quiet: true });
      return runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, stand(repo).act) });
    },
    // The human sets a reporter that names failing tests, as the stop's option says.
    human: (repo) => repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] } }),
  },
  {
    kind: "a change no step listed (uncommitted)",
    code: "uncommitted",
    first: (repo) => {
      const s = stand(repo, {
        "verify-test-coverage": () => {
          repo.write("stray.txt", "someone wrote this\n");
          return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
        },
      });
      return runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, s.act) });
    },
    // The stop asks whose it is; the human says not theirs and deletes it, as its option says.
    human: (repo) => rmSync(join(repo.dir, "stray.txt")),
  },
  {
    kind: "a test already done failing at the build's end, opened again, and its GREEN refused past its tries",
    code: "step-failed",
    first: (repo) => {
      // After the last test, t0 needs "fixed" too: the recheck at the end opens it, and its GREEN, each try failing another
      // way, is refused past its tries, with that GREEN's edits in the tree.
      const s = stand(repo, {
        "verify-test-coverage": () => {
          repo.outcomes({ byContent: { t0: ["the change", "fixed"], t1: ["the change"] } });
          return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
        },
        ...greenWithHelper(repo, (tries) => `the change\nkeeps older\nmsg: try ${tries}\n`),
      });
      return runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, s.act) });
    },
    // The next attempt's GREEN does what the test needs.
    next: (repo) => ({
      "implement-code": (id) => {
        repo.write("src.mjs", "the change\nkeeps older\nfixed\n");
        return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
      },
    }),
  },
  {
    // The session's workflow died after GREEN's agent returned and before its checkpoint: the stage is still active, with
    // no stop, and the GREEN's edits and its return are on disk.
    kind: "a workflow that died mid-step (crash)",
    code: null,
    first: async (repo) => {
      const s = stand(repo);
      for (const [role, key] of [["create-test-placeholders", "code-tdd.create-test-placeholders.-.r1.a1"], ["implement-tests", "code-tdd.implement-tests.t0.r1.a1"]]) {
        repo.artifact(key, s.act(role, key, ""));
        pb(repo, "checkpoint", "--step", role === "implement-tests" ? "red" : "placeholders", "--from", key);
      }
      repo.write("src.mjs", "half a change\n");
      repo.write("helper.mjs", "export const help = 1;\n");
      repo.artifact("code-tdd.implement-code.t0.r1.a1", { commit_subject: "make t0 pass", files_changed: ["src.mjs", "helper.mjs"] });
    },
  },
];

// The placeholders step that puts t1 in a new file, tests/c.mjs, listing it in the registry or not; its RED and GREEN.
const movedRow = (repo, { lists }) => ({
  "create-test-placeholders": () => {
    repo.write("tests/a.mjs", "placeholder t0\n");
    repo.write("tests/c.mjs", "placeholder t1\n");
    if (lists) repo.write("tests/registry.txt", "tests/a.mjs\ntests/c.mjs\ntests/registry.mjs\n");
    return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs", "tests/c.mjs", ...(lists ? ["tests/registry.txt"] : [])], tests: [row("t0"), MOVED] };
  },
  "implement-tests": (id) => {
    repo.write(id === "t0" ? "tests/a.mjs" : "tests/c.mjs", `real ${id}\n`);
    return { commit_subject: `cover ${id}`, files_changed: [id === "t0" ? "tests/a.mjs" : "tests/c.mjs"] };
  },
});

BUILD_STOPS.push(
  {
    // The live state of Task 115d2 (2026-12-07): t1 recorded covered with no commit on record while its file held its
    // placeholder, and the build sent back for a red suite stopped "the same tests still fail".
    kind: "a test recorded covered on its placeholder, and the same tests still failing at the end",
    code: "step-failed",
    first: (repo) => {
      const base = git(repo.dir, "rev-parse", "HEAD");
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      repo.write("src.mjs", "the change\nkeeps older\n");
      git(repo.dir, "commit", "-q", "-am", "t0 built, t1 at its placeholder");
      const sha = git(repo.dir, "rev-parse", "HEAD");
      repo.artifact("code-tdd.create-test-placeholders.-.r1.a1", { commit_subject: "x", files_changed: [], tests: [row("t0"), row("t1")] });
      const selector = (id) => ({ runner_id: "fake", test_file: "tests/a.mjs", test_function: id });
      updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, commits: [sha], checkpoints: [{ step: "placeholders", key: "code-tdd.create-test-placeholders.-.r1.a1", committed: false, sha: null, base }], tests: { ...ledger.tests, perTest: {
        t0: { selector: selector("t0"), red: { done: true, sha }, green: { done: true, sha } },
        t1: { selector: selector("t1"), covered: { done: true, sha: null, after: null } },
      } }, stop: { reason: "step-failed: the same tests still fail", seq: ledger.seq + 1, code: "step-failed", why: "build test by test: the same tests still fail", detail: "x", options: ["x"] } }));
    },
  },
  {
    // The placeholders step made a test file the repo's suite list does not name, on every try.
    kind: "a new test file left out of the suite list, refused past its tries",
    code: "step-failed",
    registry: true,
    first: (repo) => runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, stand(repo, movedRow(repo, { lists: false })).act) }),
    next: (repo) => movedRow(repo, { lists: true }),
  },
);

// The good build of a task that changes the older test: placeholders list it as existing, and its RED changes it.
const withOlderRow = (repo) => ({
  "create-test-placeholders": () => {
    if (!git(repo.dir, "show", "HEAD:tests/a.mjs").includes("t0")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
    return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [OLD_ROW, row("t0"), row("t1")] };
  },
  "implement-tests": (id) => {
    if (id !== "old-updated") return undefined;
    repo.write("tests/b.mjs", OLD_TEST("v2"));
    return { commit_subject: "the older test expects the change", files_changed: ["tests/b.mjs"] };
  },
});

BUILD_STOPS.push(
  {
    // pb's own build, Rework 1 in T11w (2026-12-08): the placeholders step leaves out the older test the scenarios name.
    kind: "placeholders that leave out an older test the task changes, refused past its tries",
    code: "step-failed",
    older: true,
    first: (repo) => runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, stand(repo).act) }),
    next: withOlderRow,
  },
  {
    // Its RED: the RED for a new test also rewrites the older test, another test case, on every try.
    kind: "a RED that also changes another test of the task, refused past its tries",
    code: "step-failed",
    older: true,
    first: (repo) => runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: agents(repo, stand(repo, {
      ...withOlderRow(repo),
      "create-test-placeholders": () => {
        repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
        return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1"), OLD_ROW] };
      },
      "implement-tests": (id) => {
        if (id !== "t0") return undefined;
        repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
        repo.write("tests/b.mjs", OLD_TEST("v2"));
        return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "tests/b.mjs"] };
      },
    }).act) }),
    next: withOlderRow,
  },
);

for (const { kind, code, first, human, odd, registry, older, next: nextHooks } of BUILD_STOPS) {
  test(`build: ${kind}, then pb stage fail, then a good attempt finishes clean`, async () => {
    const repo = buildRepo({ odd, registry, older });
    await first(repo);
    const stopped = repo.ledger();
    assert.equal(stopped.stop?.code ?? null, code, `attempt 1 ends as expected: ${JSON.stringify(stopped.stop)} ${JSON.stringify(stopped.stage)}`);
    human?.(repo);

    const failed = pb(repo, "stage", "fail");
    assert.equal(failed.stage, "code-tdd");
    assert.deepEqual(status(repo), [], `pb stage fail leaves the tree clean: ${JSON.stringify(failed)}`);
    const next = startNamed(repo);
    assert.equal(next.name, "code-tdd");

    const s = stand(repo, nextHooks?.(repo) ?? {});
    const again = await runScript(STAGE_SCRIPT, { ...stageArgs(next.attempt), agent: agents(repo, s.act) });

    const { stop, stages } = repo.ledger();
    assert.equal(stop, null, JSON.stringify(stop));
    assert.equal(again.result.stopReason ?? null, null);
    assert.equal(stages.at(-1).name, "code-tdd");
    assert.equal(stages.at(-1).status, "done");
    assert.deepEqual(status(repo), [], "nothing left uncommitted");
  });
}

// ---------- the safety net ----------

// A build that ended green, then the safety net from a green start, as in stage-leaves-no-edits.
async function greenNet() {
  const { repo, act } = await builtThenBroken(() => {
    throw new Error("no mend expected");
  });
  repo.write("tests/fixture.mjs", GOOD);
  git(repo.dir, "commit", "-q", "-am", "fixture back");
  startNamed(repo);
  return { repo, act };
}

const docsWith = (repo, act) => (role, key, prompt) => {
  if (role !== "update-documentation") return act(role, key, prompt);
  repo.write("CHANGELOG.md", "# Changelog\n- the change\n");
  return { ambiguity: "", notes: "", commit_subject: "docs: the change", files_changed: ["CHANGELOG.md"] };
};

const NET_STOPS = [
  {
    kind: "a reply from pb the stage can never read",
    code: "relay-unread",
    first: (repo, act) => runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: withRunner(repo, docsWith(repo, act), (commands) => (commands.at(-1) === "snapshot" ? UNREAD : undefined)) }),
  },
  {
    // The docs step's commit is refused for the reviewer's stray file, past its one try.
    kind: "a change no step listed",
    code: "step-failed",
    first: (repo, act) => runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, (role, key, prompt) => {
      if (role === "lens") repo.write("stray.txt", "a reviewer wrote this\n");
      return docsWith(repo, act)(role, key, prompt);
    }) }),
    human: (repo) => rmSync(join(repo.dir, "stray.txt")),
  },
  {
    kind: "a workflow that died after its docs edit (crash)",
    code: null,
    first: async (repo, act) => {
      const agent = withRunner(repo, docsWith(repo, act), (commands) => {
        if (commands.some((line) => line.startsWith("checkpoint --step docs"))) throw new Error("the session's workflow died");
        return undefined;
      });
      try {
        return await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent });
      } catch (e) {
        return { result: { crashed: e.message } };
      }
    },
  },
  {
    kind: "a red suite with the send-back already spent",
    code: "step-failed",
    first: async (repo, act) => {
      updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, sentBack: [...(ledger.sentBack ?? []), { from: "code-safety-net", to: "code-tdd", seq: ledger.seq }] }));
      repo.write("tests/fixture.mjs", "export const fixture = 'rewritten';\n");
      git(repo.dir, "commit", "-q", "-am", "a later commit broke the fixture");
      return runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, docsWith(repo, act)) });
    },
    // The stop is the human's: they mend the fixture, as its option says.
    human: (repo) => {
      repo.write("tests/fixture.mjs", GOOD);
      git(repo.dir, "commit", "-q", "-am", "the human mends the fixture");
    },
  },
];

for (const { kind, code, first, human } of NET_STOPS) {
  test(`safety net: ${kind}, then pb stage fail, then a good attempt finishes clean`, async () => {
    const { repo, act } = await greenNet();
    await first(repo, act);
    const stopped = repo.ledger();
    assert.equal(stopped.stop?.code ?? null, code, `attempt 1 ends as expected: ${JSON.stringify(stopped.stop)} ${JSON.stringify(stopped.stage)}`);
    human?.(repo);

    pb(repo, "stage", "fail");
    assert.deepEqual(status(repo), [], "pb stage fail leaves the tree clean");
    const next = startNamed(repo);
    assert.equal(next.name, "code-safety-net");

    const again = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(next.attempt), agent: agents(repo, docsWith(repo, act)) });

    const { stop, stages } = repo.ledger();
    assert.equal(stop, null, JSON.stringify(stop));
    assert.equal(again.result.stopReason ?? null, null, JSON.stringify(again.result).slice(0, 300));
    assert.equal(stages.at(-1).name, "code-safety-net");
    assert.equal(stages.at(-1).status, "done");
    assert.deepEqual(status(repo), [], "nothing left uncommitted");
  });
}
