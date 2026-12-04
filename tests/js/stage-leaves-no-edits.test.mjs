// A stage leaves no edit of its own uncommitted. The live case, Task 115d (2026-12-01): the placeholders step listed
// tests/js_suite.py (the JS suite's file list, in the pytest runner's folder), pb refused it as outside the test folder
// of the step's own runner and put it away, the next try changed it again without listing it, and the run went on with
// it uncommitted through the build and the safety net. pb task end then refused the dirty tree, and the session had to
// commit it by hand. Against the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { GOOD, SAFETY_NET_SCRIPT, builtThenBroken, stageArgs, startNamed } from "./built-then-broken.mjs";

after(removeTempDirs);

const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const status = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));
const committed = (repo, file) => git(repo.dir, "log", "--format=%H", "--", file) !== "";

// The tree as the run found it: no file dirty, as pb run open records it.
const atRunOpen = (repo) => updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} } }));

// A second runner whose test folder is not the rows' own: the repo's suite list lives there, as tests/js_suite.py does.
function withSuiteListRunner(repo) {
  const path = join(repo.dir, ".pairingbuddy", "test-config.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  config.runners.lister = { name: "lister", command: "node fake.mjs", test_directory: "suite", file_pattern: "test_*.py", run_args: [], selector_template: ["{test_file}::{test_function}"] };
  const text = JSON.stringify(config);
  writeFileSync(path, text);
  mkdirSync(join(repo.dir, "suite"), { recursive: true });
  repo.write("suite/listing.py", "FILES = []\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "the suite list");
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, configHash: createHash("sha256").update(text).digest("hex") }));
}

// The stand-in build: placeholders, RED and GREEN for t0 and t1, then the coverage check. hooks change a step's tries.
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

function repoFor(taskType = "bug_fix") {
  const repo = makeRepo({ taskType });
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] } });
  return repo;
}

const runBuild = (repo, stand) => runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, stand.act) });

// ---------- the case: a test step may change any runner's test folder ----------

test("placeholders that list a file in another runner's test folder commit it with the placeholders", async () => {
  const repo = repoFor();
  withSuiteListRunner(repo);
  atRunOpen(repo);
  const stand = build(repo, {
    "create-test-placeholders": () => {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      repo.write("suite/listing.py", 'FILES = ["tests/a.mjs"]\n');
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs", "suite/listing.py"], tests: [row("t0"), row("t1")] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["create-test-placeholders -"], 1, JSON.stringify(stand.refusals));
  assert.match(git(repo.dir, "show", "HEAD:suite/listing.py"), /tests\/a\.mjs/, "the suite list is committed");
  assert.deepEqual(status(repo), [], "nothing is left uncommitted");
});

test("a RED that lists a file in another runner's test folder commits it", async () => {
  const repo = repoFor();
  withSuiteListRunner(repo);
  atRunOpen(repo);
  const stand = build(repo, {
    "implement-tests": (id) => {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      if (id === "t0") repo.write("suite/listing.py", 'FILES = ["tests/a.mjs"]\n');
      return { commit_subject: `cover ${id}`, files_changed: id === "t0" ? ["tests/a.mjs", "suite/listing.py"] : ["tests/a.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["implement-tests t0"], 1, JSON.stringify(stand.refusals));
  assert.ok(committed(repo, "suite/listing.py") && git(repo.dir, "show", "HEAD:suite/listing.py").includes("tests/a.mjs"));
  assert.deepEqual(status(repo), []);
});

// ---------- the family: a step's change it did not list ----------

test("a step that changes a file it does not list is refused, names the file, and its retry that undoes it commits", async () => {
  const repo = repoFor();
  atRunOpen(repo);
  const stand = build(repo, {
    "implement-code": (id, tries) => {
      repo.write("src.mjs", "the change\n");
      if (id === "t0" && tries === 1) repo.write("notes.txt", "scratch\n");
      if (id === "t0" && tries === 2) rmSync(join(repo.dir, "notes.txt"), { force: true });
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  const refused = stand.refusals.find(({ name }) => name === "implement-code t0");
  assert.ok(refused, JSON.stringify(stand.tries));
  assert.match(refused.refusal, /notes\.txt/, "the refusal names the file");
  assert.match(refused.refusal, /not listed/, "and says no step listed it");
  assert.equal(committed(repo, "notes.txt"), false, "pb never committed it");
  assert.deepEqual(status(repo), []);
});

test("a step refused for a file it did not list commits it once its retry lists it", async () => {
  const repo = repoFor();
  atRunOpen(repo);
  const stand = build(repo, {
    "create-test-placeholders": (_id, tries) => {
      repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      repo.write("tests/list.mjs", "a.mjs\n");
      return { commit_subject: "add placeholders", files_changed: tries === 1 ? ["tests/a.mjs"] : ["tests/a.mjs", "tests/list.mjs"], tests: [row("t0"), row("t1")] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(stand.tries["create-test-placeholders -"], 2);
  assert.match(stand.refusals[0].refusal, /tests\/list\.mjs/);
  assert.ok(committed(repo, "tests/list.mjs"));
  assert.deepEqual(status(repo), []);
});

test("a step that keeps changing a file it does not list stops the run, and pb never commits the file", async () => {
  const repo = repoFor();
  atRunOpen(repo);
  const stand = build(repo, {
    "implement-code": (id) => {
      repo.write("src.mjs", "the change\n");
      repo.write("notes.txt", `scratch ${id}\n`);
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.notEqual(result.stopReason ?? null, null, "the stage stopped");
  assert.match(JSON.stringify(repo.ledger().stop), /notes\.txt/, "the stop names the file");
  assert.equal(committed(repo, "notes.txt"), false);
  assert.ok(existsSync(join(repo.dir, "notes.txt")), "and left it where it was");
});

// ---------- the stage's end ----------

test("a file an earlier refused try listed and left in the tree is committed at the stage's end", async () => {
  const repo = repoFor();
  atRunOpen(repo);
  const stand = build(repo, {
    "implement-code": (id, tries) => {
      if (id !== "t0") return undefined;
      if (tries === 1) {
        repo.write("src.mjs", "not yet\n");
        repo.write("helper.mjs", "export const help = 1;\n");
        return { commit_subject: "make t0 pass", files_changed: ["src.mjs", "helper.mjs"] };
      }
      repo.write("src.mjs", "the change\n");
      return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.ok(committed(repo, "helper.mjs"), "the file the build listed is committed");
  assert.match(git(repo.dir, "log", "-1", "--format=%s", "--", "helper.mjs"), /left uncommitted/);
  assert.deepEqual(status(repo), [], "nothing is left uncommitted");
  assert.equal(repo.ledger().stages.at(-1).status, "done");
});

test("a file no step listed, changed after the last commit, stops the stage at its end and is never committed", async () => {
  const repo = repoFor("new_feature");
  atRunOpen(repo);
  const stand = build(repo, {
    "verify-test-coverage": () => {
      repo.write("stray.txt", "a reviewer wrote this\n");
      return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.notEqual(result.stopReason ?? null, null, "the stage did not finish");
  const { stop } = repo.ledger();
  assert.equal(stop?.code, "uncommitted", JSON.stringify(stop));
  assert.match(stop.why, /stray\.txt/);
  assert.ok(stop.options.length > 0);
  assert.equal(committed(repo, "stray.txt"), false, "pb never commits a file no step listed");
  assert.ok(existsSync(join(repo.dir, "stray.txt")));
});

test("a file dirty before the run is the human's: never committed, never refused, and the stage finishes", async () => {
  const repo = repoFor();
  repo.write("human.txt", "my own work\n");
  repo.write("src.mjs", "seed\nmine too\n");
  // No baseline on the ledger (a run opened before pb kept one): pb takes the tree as its first step finds it.
  const stand = build(repo, {
    "implement-code": (id) => {
      repo.write("src.mjs", "the change\nmine too\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    },
  });
  const { result } = await runBuild(repo, stand);
  assert.deepEqual(stand.refusals.map((r) => [r.name, r.refusal.slice(0, 300)]), []);
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.deepEqual(stand.refusals.map((r) => [r.name, r.refusal.slice(0, 300)]), []);
  assert.equal(committed(repo, "human.txt"), false);
  assert.deepEqual(status(repo), ["?? human.txt"]);
});

test("a file a test run writes is no step's change: it refuses nothing", async () => {
  const repo = repoFor();
  atRunOpen(repo);
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] }, junk: "coverage.out" });
  const { result } = await runBuild(repo, build(repo));
  assert.equal(result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(committed(repo, "coverage.out"), false);
});

// ---------- the safety net, the live stage (against the built safety net) ----------

// A build that ended green, then the safety net from a green start.
async function greenSafetyNet() {
  const { repo, act } = await builtThenBroken(() => {
    throw new Error("no mend expected");
  });
  repo.write("tests/fixture.mjs", GOOD);
  git(repo.dir, "commit", "-q", "-am", "fixture back");
  startNamed(repo);
  return { repo, act };
}

test("real CLI: a safety-net reviewer that writes a file no step lists stops the stage at its end, never left active", async () => {
  const { repo, act } = await greenSafetyNet();
  const reviewer = (role, key, prompt) => {
    if (role === "lens") repo.write("stray.txt", "a reviewer wrote this\n");
    return act(role, key, prompt);
  };
  const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, reviewer) });
  const { stop, stage } = repo.ledger();
  assert.notEqual(net.result.stopReason ?? null, null, JSON.stringify(net.result).slice(0, 300));
  assert.ok(stop !== null, `pb holds a stop, so the stage is not left active with nothing recorded: ${JSON.stringify(stage)}`);
  assert.match(JSON.stringify(stop), /stray\.txt/);
  assert.equal(committed(repo, "stray.txt"), false);
});

test("real CLI: a safety-net docs step that changes a file it does not list is refused, and that file is never committed", async () => {
  const { repo, act } = await greenSafetyNet();
  const docs = (role, key, prompt) => {
    if (role !== "update-documentation") return act(role, key, prompt);
    repo.write("CHANGELOG.md", "# Changelog\n- the change\n");
    repo.write("suite.txt", "a.mjs\n");
    return { ambiguity: "", notes: "", commit_subject: "docs: the change", files_changed: ["CHANGELOG.md"] };
  };
  const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, docs) });
  assert.notEqual(net.result.stopReason ?? null, null);
  assert.match(JSON.stringify(repo.ledger().stop), /suite\.txt/, "the stop names the file");
  assert.equal(committed(repo, "suite.txt"), false);
});

test("real CLI: a safety-net docs step that lists every file it changes commits them, and the stage finishes clean", async () => {
  const { repo, act } = await greenSafetyNet();
  const docs = (role, key, prompt) => {
    if (role !== "update-documentation") return act(role, key, prompt);
    repo.write("CHANGELOG.md", "# Changelog\n- the change\n");
    repo.write("suite.txt", "a.mjs\n");
    return { ambiguity: "", notes: "", commit_subject: "docs: the change", files_changed: ["CHANGELOG.md", "suite.txt"] };
  };
  const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, docs) });
  assert.equal(net.result.stopReason ?? null, null, JSON.stringify(repo.ledger().stop));
  assert.deepEqual(status(repo), []);
  assert.equal(repo.ledger().stage.status, "done");
});

// ---------- the record pb run open keeps ----------

test("pb run open records the files already dirty, so they stay the human's for the whole run", async () => {
  const { makeRepo: makeCliRepo, pb: pbCli } = await import("./cli-repo-fixture.mjs");
  const repo = makeCliRepo({ openTask: false });
  writeFileSync(join(repo.dir, "mine.txt"), "in progress\n");
  const opened = pbCli(repo, "run", "open", "--kind", "code");
  assert.equal(opened.code, 0, opened.stderr);
  const { tree } = repo.ledger();
  assert.deepEqual(Object.keys(tree.at), ["mine.txt"]);
  assert.match(tree.at["mine.txt"], /^[0-9a-f]{40}$/);
});
