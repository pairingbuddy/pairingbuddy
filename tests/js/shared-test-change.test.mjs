// A build step that changes a shared test file (a fixture, a helper) runs the tests that use it before it commits. The
// live case, 2026-12-03: a RED sent back to rewrite its test also rewrote tests/js/cli-repo-fixture.mjs, which ~30 tests
// outside the task use. Its own test and the task's closed tests passed, so pb committed it, and the build ended with
// the suite red. Against the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

after(removeTempDirs);

const GOOD = "export const fixture = 'good fixture';\n";
const BROKEN = "export const fixture = 'rewritten';\n";

// A repo with a shared fixture and an older test file outside the task that uses it.
function repoWithSharedFixture(taskType = "bug_fix") {
  const repo = makeRepo({ taskType });
  repo.write("tests/fixture.mjs", GOOD);
  repo.write("tests/b.mjs", 'import { fixture } from "./fixture.mjs";\n');
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "an older test that uses the fixture");
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] }, needsFiles: { "tests/b.mjs::older": [["tests/fixture.mjs", "good fixture"]] } });
  return repo;
}

const runs = (repo) => readFileSync(join(repo.dir, ".git", "test-runs.log"), "utf8");
const lastLines = (repo, n) => git(repo.dir, "log", "--format=%s", `-${n}`).split("\n");

// The stand-in build: placeholders, RED and GREEN for t0 and t1. hooks change what a step does on a given try.
function build(repo, hooks = {}) {
  const tries = {};
  const refusals = [];
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    const refusal = prompt.includes("<previous_refusal>") ? blockOf(prompt, "previous_refusal") : "";
    if (refusal) refusals.push({ name, refusal });
    const hooked = hooks[role]?.(id, tries[name], refusal);
    if (hooked !== undefined) return hooked;
    if (role === "create-test-placeholders") {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role}`);
  };
  return { act, tries, refusals };
}

const runBuild = (repo, stand) => runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, stand.act) });

test("a RED that breaks a shared fixture is refused, names the broken test file, and its retry commits", async () => {
  const repo = repoWithSharedFixture();
  const stand = build(repo, {
    "implement-tests": (id, tries) => {
      if (id !== "t0") return undefined;
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      repo.write("tests/fixture.mjs", tries === 1 ? BROKEN : `${GOOD}export const extra = 1;\n`);
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "tests/fixture.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  const refused = stand.refusals.find(({ name }) => name === "implement-tests t0");
  assert.ok(refused, "the first RED was refused");
  assert.match(refused.refusal, /tests\/fixture\.mjs/, "the refusal names the shared file");
  assert.match(refused.refusal, /tests\/b\.mjs/, "and the test file it broke");
  assert.match(runs(repo), /tests\/b\.mjs/, "pb ran the test file that uses the fixture");
  assert.match(readFileSync(join(repo.dir, "tests", "fixture.mjs"), "utf8"), /good fixture/);
  assert.ok(repo.ledger().tests.shared, "the run is recorded");
});

test("a RED that changes only its own test file runs no other test file", async () => {
  const repo = repoWithSharedFixture();
  const { result } = await runBuild(repo, build(repo));
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.doesNotMatch(runs(repo), /tests\/b\.mjs/);
});

test("a shared change that keeps the tests using it green commits at once", async () => {
  const repo = repoWithSharedFixture();
  const stand = build(repo, {
    "implement-tests": (id) => {
      if (id !== "t0") return undefined;
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      repo.write("tests/fixture.mjs", `${GOOD}// tidied\n`);
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "tests/fixture.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-tests t0"], 1);
  assert.match(runs(repo), /tests\/b\.mjs/);
});

// The task's own placeholders fail by design: a shared change's run of their file does not count them against it.
test("the task's own tests still at their placeholder do not refuse a shared change", async () => {
  const repo = repoWithSharedFixture();
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["the change"] }, needsFiles: { "tests/b.mjs::older": [["tests/fixture.mjs", "good fixture"]] } });
  repo.write("tests/b.mjs", 'import { fixture } from "./fixture.mjs";\n');
  const stand = build(repo, {
    "implement-tests": (id) => {
      if (id !== "t0") return undefined;
      // a.mjs now uses the fixture too, so its run holds t1, still a placeholder.
      repo.write("tests/a.mjs", 'real t0\nplaceholder t1\nimport "./fixture.mjs";\n');
      repo.write("tests/fixture.mjs", `${GOOD}// tidied\n`);
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "tests/fixture.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-tests t0"], 1, JSON.stringify(stand.refusals));
  assert.match(runs(repo), /"tests\/b\.mjs/, "the other file that uses the fixture ran");
  assert.match(runs(repo), /^"tests\/a\.mjs"$/m, "and the file holding the task's placeholders ran on its own, so it hides no failure beside it");
});

// GREEN's own code is its own: a helper in the test folder it changes is shared, as at RED.
test("a GREEN that breaks a shared test helper is refused and its retry commits", async () => {
  const repo = repoWithSharedFixture();
  const stand = build(repo, {
    "implement-code": (id, tries) => {
      if (id !== "t0") return undefined;
      repo.write("src.mjs", "the change\n");
      repo.write("tests/fixture.mjs", tries === 1 ? BROKEN : GOOD);
      return { commit_subject: "make t0 pass", files_changed: tries === 1 ? ["src.mjs", "tests/fixture.mjs"] : ["src.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  const refused = stand.refusals.find(({ name }) => name === "implement-code t0");
  assert.ok(refused, JSON.stringify(stand.tries));
  assert.match(refused.refusal, /tests\/b\.mjs/);
  assert.ok(!lastLines(repo, 20).some((line) => /rewritten/.test(line)));
});

// The refactor's tests fixer has the task's test files as its own; any other test-side file is shared.
test("a refactor fix that breaks a shared fixture is left as is, and the fixture stays as it was", async () => {
  const repo = repoWithSharedFixture("new_feature");
  let lensCalls = 0;
  const stand = build(repo, {
    lens: () => {
      lensCalls += 1;
      return lensCalls === 1 ? { ambiguity: null, not_checked: null, findings: [{ focus: "test-quality", where: "tests/a.mjs", what: "tidy", why: "reads better", severity: "minor" }] } : { ambiguity: null, not_checked: null, findings: [] };
    },
    "refactor-tests": () => {
      repo.write("tests/fixture.mjs", BROKEN);
      return { commit_subject: "tidy", files_changed: ["tests/fixture.mjs"], renamed: [] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.ok(stand.refusals.some(({ name, refusal }) => name.startsWith("refactor-tests") && /tests\/b\.mjs/.test(refusal)), JSON.stringify(stand.refusals));
  assert.equal(git(repo.dir, "show", "HEAD:tests/fixture.mjs") + "\n", GOOD, "no commit holds the broken fixture");
});

// A RED that passes at once after an earlier GREEN is kept as covered and commits its test file: the same check holds.
test("a covered RED that breaks a shared fixture is refused before it is kept", async () => {
  const repo = repoWithSharedFixture();
  const stand = build(repo, {
    "implement-tests": (id, tries) => {
      if (id !== "t1") return undefined;
      repo.write("tests/a.mjs", "real t0\nreal t1\n");
      repo.write("tests/fixture.mjs", tries === 1 ? BROKEN : GOOD);
      return { commit_subject: "cover t1", files_changed: tries === 1 ? ["tests/a.mjs", "tests/fixture.mjs"] : ["tests/a.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.ok(stand.refusals.some(({ name, refusal }) => name === "implement-tests t1" && /tests\/b\.mjs/.test(refusal)), JSON.stringify(stand.refusals));
  assert.equal(repo.ledger().tests.perTest.t1.covered?.done, true, "t1 ended covered");
});

// A RED sent back from GREEN rewrites its test, the live path: the same check holds on that RED.
test("a RED sent back from GREEN that breaks a shared fixture is refused", async () => {
  const repo = repoWithSharedFixture();
  let greens = 0;
  const stand = build(repo, {
    "implement-code": (id) => {
      if (id !== "t0") return undefined;
      greens += 1;
      // GREEN cannot pass without a change to the test: it says so twice, and pb sends the test back to RED.
      if (greens <= 2) return { commit_subject: "make t0 pass", files_changed: [], ambiguity: "the test reads the wrong fixture" };
      repo.write("src.mjs", "the change\n");
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    },
    "implement-tests": (id, tries) => {
      if (id !== "t0") return undefined;
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      if (tries === 2) repo.write("tests/fixture.mjs", BROKEN);
      if (tries === 3) repo.write("tests/fixture.mjs", GOOD);
      return { commit_subject: "cover t0", files_changed: tries === 2 ? ["tests/a.mjs", "tests/fixture.mjs"] : ["tests/a.mjs"] };
    },
  });
  await runBuild(repo, stand);
  assert.ok(stand.refusals.some(({ name, refusal }) => name === "implement-tests t0" && /tests\/b\.mjs/.test(refusal)), JSON.stringify(stand.refusals.map(({ name, refusal }) => [name, refusal.slice(0, 160)])));
  assert.equal(git(repo.dir, "show", "HEAD:tests/fixture.mjs") + "\n", GOOD, "no commit holds the broken fixture");
});

// ---------- production code and the step's own test file ----------

// An older test outside the task that uses the production code GREEN changes: it passes while src.mjs keeps its line.
function repoWithCodeUser() {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.write("src.mjs", "seed\nkeeps older\n");
  repo.write("tests/b.mjs", 'import "../src.mjs";\ntest("older", () => {});\n');
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "an older test that uses the code");
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] }, needsFiles: { "tests/b.mjs::older": [["src.mjs", "keeps older"]] } });
  return repo;
}

test("a GREEN whose code breaks a test outside the task is refused, names it, and its retry commits", async () => {
  const repo = repoWithCodeUser();
  const stand = build(repo, {
    "implement-code": (id, tries) => {
      if (id !== "t0") return undefined;
      repo.write("src.mjs", tries === 1 ? "the change\n" : "the change\nkeeps older\n");
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  const refused = stand.refusals.find(({ name }) => name === "implement-code t0");
  assert.ok(refused, JSON.stringify(stand.tries));
  assert.match(refused.refusal, /src\.mjs/, "the refusal names the code it changed");
  assert.match(refused.refusal, /tests\/b\.mjs/, "and the test file that broke");
  assert.match(git(repo.dir, "show", "HEAD:src.mjs"), /keeps older/, "no commit holds the breaking code");
});

test("a GREEN whose code keeps the tests that use it green commits at once, and ran them", async () => {
  const repo = repoWithCodeUser();
  const stand = build(repo, {
    "implement-code": (id) => {
      repo.write("src.mjs", "the change\nkeeps older\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-code t0"], 1, JSON.stringify(stand.refusals));
  assert.match(runs(repo), /tests\/b\.mjs/, "pb ran the test file that uses the code");
});

test("a RED that rewrites its own test file and breaks an older test in it is refused, and its retry commits", async () => {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.write("tests/a.mjs", 'older stays\ntest("older", () => {});\n');
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "an older test in the file the task adds to");
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["the change"] }, needsFiles: { "tests/a.mjs::older": [["tests/a.mjs", "older stays"]] } });
  const stand = build(repo, {
    "create-test-placeholders": () => {
      repo.write("tests/a.mjs", "older stays\nplaceholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    },
    "implement-tests": (id, tries) => {
      const keep = id !== "t0" || tries > 1 ? "older stays\n" : "";
      repo.write("tests/a.mjs", id === "t0" ? `${keep}real t0\nplaceholder t1\n` : `${keep}real t0\nreal t1\n`);
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  const refused = stand.refusals.find(({ name }) => name === "implement-tests t0");
  assert.ok(refused, JSON.stringify(stand.tries));
  assert.match(refused.refusal, /older/, "the refusal names the older test it broke");
  assert.match(git(repo.dir, "show", "HEAD:tests/a.mjs"), /older stays/);
});

test("a shared check that ran no test in files that hold tests is refused, not a silent pass", async () => {
  const repo = repoWithSharedFixture();
  repo.write("tests/b.mjs", 'import { fixture } from "./fixture.mjs";\ntest("older", () => {});\n');
  git(repo.dir, "commit", "-qam", "b holds a test");
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] }, noTestsIn: ["tests/b.mjs", "tests/fixture.mjs"] });
  const stand = build(repo, {
    "implement-tests": (id, tries) => {
      if (id !== "t0") return undefined;
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      if (tries === 1) repo.write("tests/fixture.mjs", `${GOOD}// tidied\n`);
      return { commit_subject: "cover t0", files_changed: tries === 1 ? ["tests/a.mjs", "tests/fixture.mjs"] : ["tests/a.mjs"] };
    },
  });
  await runBuild(repo, stand);
  const refused = stand.refusals.find(({ name }) => name === "implement-tests t0");
  assert.ok(refused, JSON.stringify(stand.tries));
  assert.match(refused.refusal, /ran no test/);
  assert.match(refused.refusal, /tests\/b\.mjs/);
});

test("a flaky test in a shared check (it fails, then passes on the same tree) refuses nothing and is recorded", async () => {
  const repo = repoWithCodeUser();
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["the change"] }, flips: ["tests/b.mjs::older"] });
  const stand = build(repo, {
    "implement-code": (id) => {
      repo.write("src.mjs", "the change\nkeeps older\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-code t0"], 1, JSON.stringify(stand.refusals));
  const bRuns = runs(repo).split("\n").filter((line) => line.includes("tests/b.mjs"));
  assert.equal(bRuns.length, 2, `the failing check ran once more, and passed: ${runs(repo)}`);
});
