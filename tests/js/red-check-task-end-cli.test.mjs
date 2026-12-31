// A task ends only when every check pb knows is green (live, 2026-12-21: a task was ticked done with lint and format red,
// excused because they were red at its baseline too; the next task stopped on them, and the human fixed them outside pb).
// The family, over a stub suite, a stub lint (lint.mjs fails while style.txt holds "bad") and a stub fixer (fix.mjs
// rewrites lower-case "bad" only): a red lint is pb's to fix first, its fix committed as the task's own; what is still red
// goes to the build, never to the human; and a stop whose checks are green again at a new HEAD clears on the next status.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { execFileSync } from "./pb-in-process.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { env, makeRepo, pb, pbWithEnv } from "./cli-repo-fixture.mjs";

const NET = "code-safety-net";
const TDD = "code-tdd";
const LINT = ["node", "lint.mjs"];
const FILES = {
  ".gitignore": ".pairingbuddy/\n",
  "fake.mjs": "process.exit(0);\n",
  "lint.mjs": 'import { readFileSync } from "node:fs";\nprocess.exit(/bad/i.test(readFileSync("style.txt", "utf8")) ? 1 : 0);\n',
  "fix.mjs": 'import { readFileSync, writeFileSync } from "node:fs";\nwriteFileSync("style.txt", readFileSync("style.txt", "utf8").replaceAll("bad", "good"));\n',
};
const CONFIG = { source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake", lint_commands: [LINT.join(" ")] };

const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const ok = (result) => {
  assert.equal(result.code, 0, result.stderr + result.stdout);
  return JSON.parse(result.stdout);
};
const editLedger = (repo, change) => writeLedger(ledgerPath(repo), change(readLedger(ledgerPath(repo))));
const lintRun = (exitCode) => ({ runner: "lint", argv: LINT, exitCode, timedOut: false, failures: [], excerpt: exitCode === 0 ? "" : "style.txt: bad" });

// A repo whose lint was already red when the task started (its baseline says so), with fix_commands or not.
function redLintRepo({ style, fix = true, ledger = {} }) {
  const repo = makeRepo({ configGlobs: ["**"] });
  for (const [file, text] of Object.entries({ ...FILES, "style.txt": style })) writeFileSync(join(repo.dir, file), text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "the project");
  const config = JSON.stringify({ ...CONFIG, ...(fix ? { fix_commands: ["node fix.mjs"] } : {}) });
  writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), config);
  const head = git(repo, "rev-parse", "HEAD");
  const baseline = { passed: false, head, greenBefore: null, runs: [{ runner: "fake", argv: ["node", "fake.mjs"], exitCode: 0, timedOut: false, failures: [] }, lintRun(1)] };
  editLedger(repo, (current) => ({ ...current, configHash: createHash("sha256").update(config).digest("hex"), tests: { baseline }, ...ledger }));
  return repo;
}

const FINISHED = { plan: { path: "", title: "" }, stage: { name: NET, status: "done", runId: "wf_2", attempt: 1, startedAt: null }, stages: [{ name: "intake", status: "done" }, { name: "code-config", status: "done", attempt: 1 }, { name: NET, status: "done", attempt: 1 }], gates: { "G:type": { source: "auto" }, "G:task-end": { source: "auto" } } };
const AT_NET = { taskType: "new_feature", stage: { name: NET, status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: [{ name: "intake", status: "done" }, { name: "code-scenarios", status: "done", attempt: 1 }, { name: TDD, status: "done", attempt: 1 }], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } };

test("a red lint is fixed by the project's fix command, committed as the task's own, and the task ends with no question", () => {
  const repo = redLintRepo({ style: "bad\n", ledger: FINISHED });
  const before = git(repo, "rev-parse", "HEAD");

  const full = ok(pb(repo, "test", "--full"));

  assert.equal(full.passed, true, JSON.stringify(full.runs));
  assert.equal(readFileSync(join(repo.dir, "style.txt"), "utf8"), "good\n");
  assert.equal(git(repo, "rev-parse", "HEAD~1"), before, "the fix is one commit of its own");
  assert.equal(git(repo, "status", "--porcelain"), "");
  assert.ok(readLedger(ledgerPath(repo)).commits.includes(git(repo, "rev-parse", "HEAD")), "the fix is the task's commit");
  assert.equal(ok(pb(repo, "task", "end")).ok, true);
});

test("a lint the fix command leaves red fails the full suite, though it was red at the task's start, and goes to the build", () => {
  const repo = redLintRepo({ style: "BAD\n", ledger: AT_NET });

  const full = ok(pb(repo, "test", "--full"));
  const back = ok(pb(repo, "stage", "back"));

  assert.equal(full.passed, false, "a red lint is never excused by the baseline");
  assert.equal(back.to, TDD, JSON.stringify(back));
  assert.equal(readLedger(ledgerPath(repo)).stop, null, "nothing waits on the human");
});

// A red is a fact only for the inputs it ran under (auto-loop.mjs parkInputs). Live: a build stopped tests-red under an old
// config and pb build, and once they changed it stopped again on the same stored red, never run again.
test("a run stopped on a red check clears on the next status once pb's build changed since the checks ran red", () => {
  const OLD_BUILD = { PB_BUILD: "an older pb build" };
  const repo = redLintRepo({ style: "BAD\n", fix: false, ledger: AT_NET });
  ok(pbWithEnv(repo, OLD_BUILD, "test", "--full"));
  editLedger(repo, (current) => ({ ...current, stop: { reason: "tests-red: the full suite fails", seq: 1, code: "tests-red", why: "safety net: the tests were not green" } }));
  ok(pbWithEnv(repo, OLD_BUILD, "status", "--action"));
  assert.equal(readLedger(ledgerPath(repo)).stop?.code, "tests-red", "under the same build: the stop stands");

  const status = ok(pb(repo, "status", "--action"));

  assert.equal(readLedger(ledgerPath(repo)).stop, null, JSON.stringify(status));
  assert.match(status.action, /judges every check/);
});

test("a run stopped on a red check clears on the next status once a commit changed the code, and the stage judges it again", () => {
  const stop = { reason: "tests-red: the full suite fails", seq: 1, code: "tests-red", why: "safety net: the tests were not green" };
  const repo = redLintRepo({ style: "BAD\n", fix: false, ledger: AT_NET });
  ok(pb(repo, "test", "--full"));
  editLedger(repo, (current) => ({ ...current, stop }));
  ok(pb(repo, "status", "--action"));
  assert.equal(readLedger(ledgerPath(repo)).stop?.code, "tests-red", "still red at the same HEAD: the stop stands");

  writeFileSync(join(repo.dir, "style.txt"), "fine\n");
  git(repo, "commit", "-q", "-am", "fix the lint by hand");
  const status = ok(pb(repo, "status", "--action"));

  assert.equal(readLedger(ledgerPath(repo)).stop, null, JSON.stringify(status));
  assert.match(status.action, /judges every check/);
  assert.equal(ok(pb(repo, "test", "--full")).passed, true, "every check is green on the new code");
});
