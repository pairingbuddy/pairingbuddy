// One rule for every step's end, whatever ended it: the tree is left committed or restored, and the generated files are
// rebuilt (cli/pb.mjs endStep). A review fix sits in the tree of a safety net whose generator (gen.mjs) builds an ignored
// out/all.txt from src/*.txt, as a workspace package's build does; the fix rebuilt it from its own sources. Over real git
// and the real pb CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { execFileSync } from "./pb-in-process.mjs";
import { env, makeRepo, pb } from "./cli-repo-fixture.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

const STAGE = "code-safety-net";
const ATTEMPT = 2;
const FIX_KEY = `${STAGE}.fix.g1.r2.a${ATTEMPT}`;
const DOCS_KEY = `${STAGE}.update-documentation.-.r1.a${ATTEMPT}`;

const GEN = [
  'import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";',
  'const all = readdirSync("src").sort().map((name) => readFileSync(`src/${name}`, "utf8")).join("");',
  'if (process.argv.includes("--check")) {',
  "  let now = null;",
  '  try { now = readFileSync("out/all.txt", "utf8"); } catch {}',
  "  process.exit(now === all ? 0 : 1);",
  "}",
  'mkdirSync("out", { recursive: true });',
  'writeFileSync("out/all.txt", all);',
  "",
].join("\n");

const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const artifact = (repo, key, doc) => writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, ...doc }));
const write = (repo, files) => {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo.dir, file)), { recursive: true });
    writeFileSync(join(repo.dir, file), content);
  }
};
const read = (repo, file) => readFileSync(join(repo.dir, file), "utf8");
const dirty = (repo) => git(repo, "status", "--porcelain", "--untracked-files=all", "--", ".", ":(exclude).pairingbuddy");
const ok = (result) => {
  assert.equal(result.code, 0, result.stderr + result.stdout);
  return JSON.parse(result.stdout);
};

// A code mend's safety net at attempt 2, its docs step done, with a review fix of src/a.txt in the tree that pb has not
// committed: the fix listed it, and rebuilt out/all.txt (ignored) from it.
function fixInTree() {
  const repo = makeRepo({ ledger: { taskType: "code_mend", stage: { name: STAGE, status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null } } });
  write(repo, { ".gitignore": ".pairingbuddy/\nout/\n", "gen.mjs": GEN, "fake.mjs": "process.exit(0);\n", "tests/a.mjs": "// a test\n", "src/a.txt": "a1\n" });
  writeFileSync(join(repo.dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ generated: [{ command: "node gen.mjs", check: "node gen.mjs --check", outputs: ["out/*.txt"] }] }));
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "the generator");
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, tree: { at: {} } }));
  write(repo, { "src/a.txt": "fixed\n", "out/all.txt": "fixed\n" });
  artifact(repo, FIX_KEY, { ambiguity: "", commit_subject: "fix the finding", files_changed: ["src/a.txt"], approach: "fix it" });
  return repo;
}

// The safety net's end: its docs step committed, and the full suite ran on the tree with the fix in it.
function docsDoneAndSuiteRun(repo) {
  artifact(repo, DOCS_KEY, { ambiguity: "", commit_subject: "", files_changed: [], docs_updated: [], status: "no_changes" });
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, checkpoints: [...(ledger.checkpoints ?? []), { step: "docs", key: DOCS_KEY, committed: false, sha: null, stage: STAGE, attempt: ATTEMPT }] }));
  ok(pb(repo, "test", "--full"));
}

// A fix whose tests ran red: pb rolls it back.
function redFix(repo) {
  updateLedger(ledgerPath(repo), (ledger) => ({
    ...ledger,
    tests: { ...ledger.tests, checkpoint: { stage: STAGE, attempt: ATTEMPT, passed: false, red: true, runs: [{ runner: "fake", argv: [], exitCode: 1, signal: null, timedOut: false, durationMs: 1, excerpt: "FAIL tests/a.mjs", excerptTruncated: false }] } },
  }));
}

// How a step can end, what pb is asked, and what the tree must hold after: the fix committed, or put back to HEAD.
const ENDS = {
  "a rollback": { before: redFix, words: ["rollback", "--from", FIX_KEY], fix: "restored" },
  "a finish": { before: docsDoneAndSuiteRun, words: ["stage", "finish"], fix: "committed" },
  "a stop": { before: () => {}, words: ["stage", "stop", "step-failed"], fix: "restored" },
};

test("a rolled-back fix leaves no generated file stale: pb rebuilds it from the sources the rollback put back", () => {
  const repo = fixInTree();
  redFix(repo);

  ok(pb(repo, "rollback", "--from", FIX_KEY));

  assert.equal(read(repo, "src/a.txt"), "a1\n");
  assert.equal(read(repo, "out/all.txt"), "a1\n", "the output matches its sources again");
});

test("a safety net that stops with a review fix in the tree leaves nothing for the session to commit: the fix is kept under a rollback ref", () => {
  const repo = fixInTree();

  ok(pb(repo, "stage", "stop", "step-failed"));

  assert.equal(dirty(repo), "", "nothing is left for the session to commit");
  const kept = repo.ledger().leftovers.at(-1);
  assert.deepEqual(kept.paths, ["src/a.txt"]);
  assert.match(git(repo, "diff", "HEAD", kept.ref, "--", "src/a.txt"), /\+fixed/, "the fix stays reachable");
});

for (const [kind, { before, words, fix }] of Object.entries(ENDS)) {
  test(`every step's end leaves the tree committed or restored and the generated files rebuilt: ${kind}`, () => {
    const repo = fixInTree();
    before(repo);

    ok(pb(repo, ...words));

    assert.equal(dirty(repo), "", "no change is left uncommitted");
    assert.equal(fix === "committed" ? git(repo, "show", "HEAD:src/a.txt") : read(repo, "src/a.txt").trim(), fix === "committed" ? "fixed" : "a1");
    assert.equal(read(repo, "out/all.txt"), read(repo, "src/a.txt"), "the generated file matches its sources");
  });
}
