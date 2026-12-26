// Scenarios: snapshot-verb, snapshot-subject-and-changed, corpus-sources, corpus-confinement, snapshot-determinism. CLI cases for `pb snapshot`.
import { test } from "node:test";
import assert from "node:assert/strict";

import { VERBS } from "../../cli/pb.mjs";
import { NEAREST_TOTAL_CAP, PIECE_MAX_BYTES, PIECE_MAX_LINES, namedFiles, nearestFiles } from "../../shared-node/snapshot.mjs";
import { buildKey } from "../../shared-node/keys.mjs";
import { classOf } from "../../shared-node/verbs.mjs";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "./pb-in-process.mjs";
import { join } from "node:path";
import { makeRepo, pb, env } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { updateLedger, writeLedger } from "../../shared-node/ledger.mjs";

// A repo with an open unit and one commit after the unit's base, so HEAD differs from baseSha.
function repoWithOpenUnitAndCommits() {
  const repo = makeRepo({ openTask: false, remote: true });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);
  writeFileSync(join(repo.dir, "b.txt"), "b\n");
  for (const args of [["add", "b.txt"], ["commit", "-q", "-m", "change b"]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" });
  return repo;
}

test("snapshot_verb_is_runner_class", () => {
  assert.equal(classOf("snapshot"), "runner", "snapshot is a runner-class verb");
  assert.equal(typeof VERBS.snapshot, "function", "the CLI VERBS table dispatches snapshot");
});

test("snapshot_refuses_without_open_unit", () => {
  const repo = makeRepo();
  const runDir = join(repo.dir, ".pairingbuddy", "run");
  const before = readdirSync(runDir).sort();

  const result = pb(repo, "snapshot");

  assert.notEqual(result.code, 0, "pb snapshot exits non-zero when no unit is open");
  assert.match(result.stderr, /no unit is open/, "the refusal says no unit is open");
  assert.equal(existsSync(join(runDir, "subject.diff")), false, "no subject.diff is written");
  assert.equal(existsSync(join(runDir, "changed.json")), false, "no changed.json is written");
  assert.equal(existsSync(join(runDir, "corpus.json")), false, "no corpus.json is written");
  assert.deepEqual(readdirSync(runDir).sort(), before, "the run dir is untouched");
});

test("snapshot_refuses_extra_arguments", () => {
  const repo = repoWithOpenUnitAndCommits();
  const runDir = join(repo.dir, ".pairingbuddy", "run");
  const before = readdirSync(runDir).sort();

  const result = pb(repo, "snapshot", "extra");

  assert.notEqual(result.code, 0, "pb snapshot with an argument exits non-zero");
  assert.match(result.stderr, /usage: pb snapshot/, "the failure is a usage message for pb snapshot");
  assert.deepEqual(readdirSync(runDir).sort(), before, "no snapshot files are written");
});

test("snapshot_writes_subject_diff", () => {
  const repo = repoWithOpenUnitAndCommits();
  writeFileSync(join(repo.dir, "a.txt"), "a\nmore\n");
  for (const args of [["add", "a.txt"], ["commit", "-q", "-m", "change a"]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" });

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const diff = readFileSync(join(repo.dir, ".pairingbuddy", "run", "subject.diff"), "utf8");
  assert.match(diff, /diff --git a\/a\.txt b\/a\.txt[\s\S]*\+more/, "subject.diff holds the modified file's diff");
  assert.match(diff, /diff --git a\/b\.txt b\/b\.txt\nnew file mode[\s\S]*\+b/, "subject.diff holds the added file's diff");
});

test("snapshot_writes_changed_json_sorted", () => {
  const repo = repoWithOpenUnitAndCommits();
  writeFileSync(join(repo.dir, "a.txt"), "a\nmore\n");
  writeFileSync(join(repo.dir, "z.txt"), "z\n");
  writeFileSync(join(repo.dir, "m.txt"), "m\n");
  for (const args of [["add", "z.txt", "a.txt", "m.txt"], ["commit", "-q", "-m", "more changes"]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" });

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const changed = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "changed.json"), "utf8"));
  assert.deepEqual(changed, [
    { path: "a.txt", status: "M" },
    { path: "b.txt", status: "A" },
    { path: "m.txt", status: "A" },
    { path: "z.txt", status: "A" },
  ], "changed.json lists each changed path with its status, sorted by path");
});

test("snapshot_empty_change_writes_empty_files", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const runDir = join(repo.dir, ".pairingbuddy", "run");
  assert.equal(readFileSync(join(runDir, "subject.diff"), "utf8"), "", "subject.diff is empty when HEAD equals baseSha");
  assert.deepEqual(JSON.parse(readFileSync(join(runDir, "changed.json"), "utf8")), [], "changed.json is an empty list");
  assert.equal(existsSync(join(runDir, "corpus.json")), true, "corpus.json is still written");
});

test("corpus_includes_in_repo_docs", () => {
  const repo = repoWithOpenUnitAndCommits();
  writeFileSync(join(repo.dir, "guide.md"), "guide\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "doc-config.json"), JSON.stringify({ in_repo_docs: ["guide.md"] }));

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const corpus = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "corpus.json"), "utf8"));
  assert.ok(corpus.paths.includes("guide.md"), "corpus.json paths include the in_repo_docs entry guide.md");
});

test("corpus_includes_conventions_and_claude_md", () => {
  const repo = repoWithOpenUnitAndCommits();
  writeFileSync(join(repo.dir, "commit-rules.md"), "commit\n");
  writeFileSync(join(repo.dir, "pr-rules.md"), "pr\n");
  writeFileSync(join(repo.dir, "CLAUDE.md"), "claude\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ commit: { conventions: ["commit-rules.md"] }, pr: { conventions: ["pr-rules.md"] } }));

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const corpus = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "corpus.json"), "utf8"));
  assert.ok(corpus.paths.includes("commit-rules.md"), "corpus.json paths include commit.conventions");
  assert.ok(corpus.paths.includes("pr-rules.md"), "corpus.json paths include pr.conventions");
  assert.ok(corpus.paths.includes("CLAUDE.md"), "corpus.json paths include CLAUDE.md");
});

test("corpus_includes_nearest_files_to_changed_paths", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  const commit = (msg) => { for (const args of [["add", "src"], ["commit", "-q", "-m", msg]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" }); };
  mkdirSync(join(repo.dir, "src", "deep"), { recursive: true });
  writeFileSync(join(repo.dir, "src", "deep", "sibling.js"), "s\n");
  commit("add sibling");
  execFileSync("git", ["push", "-q", "origin", "main"], { cwd: repo.dir, env: env(), stdio: "ignore" });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);
  writeFileSync(join(repo.dir, "src", "deep", "changed.js"), "1\n");
  commit("add changed");

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const corpus = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "corpus.json"), "utf8"));
  assert.ok(corpus.paths.includes("src/deep/sibling.js"), "the sibling of the changed path is in the corpus");
  assert.ok(corpus.paths.includes("a.txt"), "a file at the repo root, two directories up, is in the corpus");
  assert.ok(!corpus.paths.includes("src/deep/changed.js"), "the changed file itself is not in the corpus");
});

test("corpus_nearest_capped_per_changed_path", () => {
  const siblings = ["h", "g", "f", "e", "d", "c", "b", "a"].map((n) => `src/${n}.js`);
  const tracked = [...siblings, "src/changed.js"];

  const nearest = nearestFiles(tracked, ["src/changed.js"]);

  assert.deepEqual(nearest, ["src/a.js", "src/b.js", "src/c.js", "src/d.js", "src/e.js"], "8 siblings give the closest 5 in name order for one changed path");
});

test("corpus_skips_missing_docs", () => {
  const repo = repoWithOpenUnitAndCommits();
  writeFileSync(join(repo.dir, "guide.md"), "guide\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "doc-config.json"), JSON.stringify({ in_repo_docs: ["guide.md", "missing.md"] }));

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds despite the missing doc, stderr: ${result.stderr}`);
  const corpus = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "corpus.json"), "utf8"));
  assert.ok(!corpus.paths.includes("missing.md"), "the missing configured doc is absent from corpus.json");
  assert.ok(corpus.paths.includes("guide.md"), "the existing configured doc is still in corpus.json");
});

test("corpus_excludes_paths_outside_repo", () => {
  const repo = repoWithOpenUnitAndCommits();
  writeFileSync(join(repo.dir, "guide.md"), "guide\n");
  const outside = join(repo.dir, "..", "outside-doc.md");
  writeFileSync(outside, "outside\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "doc-config.json"), JSON.stringify({ in_repo_docs: ["guide.md", outside, "../outside-doc.md"] }));

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const corpus = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "corpus.json"), "utf8"));
  assert.ok(corpus.paths.includes("guide.md"), "the in-repo doc is still in the corpus");
  assert.ok(!corpus.paths.includes(outside), "the absolute path outside the repo is excluded");
  assert.ok(!corpus.paths.includes("../outside-doc.md"), "the ../ path outside the repo is excluded");
});

test("corpus_excludes_symlinks_escaping_repo", () => {
  const repo = repoWithOpenUnitAndCommits();
  writeFileSync(join(repo.dir, "real.md"), "real\n");
  const outside = join(repo.dir, "..", "outside-target.md");
  writeFileSync(outside, "outside\n");
  symlinkSync(outside, join(repo.dir, "escape.md"));
  symlinkSync(join(repo.dir, "real.md"), join(repo.dir, "inside.md"));
  writeFileSync(join(repo.dir, ".pairingbuddy", "doc-config.json"), JSON.stringify({ in_repo_docs: ["escape.md", "inside.md"] }));

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const corpus = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "corpus.json"), "utf8"));
  assert.ok(!corpus.paths.includes("escape.md"), "the symlink to a file outside the repo is excluded");
  assert.ok(corpus.paths.includes("inside.md"), "the symlink to a file inside the repo is kept");
});

test("snapshot_byte_identical_on_rerun", () => {
  const files = ["subject.diff", "changed.json", "corpus.json"];
  const snapshotOf = (repo) => {
    writeFileSync(join(repo.dir, "guide.md"), "guide\n");
    writeFileSync(join(repo.dir, ".pairingbuddy", "doc-config.json"), JSON.stringify({ in_repo_docs: ["guide.md"] }));
    const result = pb(repo, "snapshot");
    assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
    return files.map((f) => readFileSync(join(repo.dir, ".pairingbuddy", "run", f), "utf8"));
  };
  const first = repoWithOpenUnitAndCommits();
  const second = repoWithOpenUnitAndCommits();

  const firstRun = snapshotOf(first);
  const rerun = files.map((f) => readFileSync(join(first.dir, ".pairingbuddy", "run", f), "utf8"));
  assert.equal(pb(first, "snapshot").code, 0, "the rerun succeeds");
  const rerunAfter = files.map((f) => readFileSync(join(first.dir, ".pairingbuddy", "run", f), "utf8"));
  const otherPath = snapshotOf(second);

  assert.notEqual(first.dir, second.dir, "the two repos live at different absolute paths");
  assert.deepEqual(rerunAfter, firstRun, "a second pb snapshot on the same repo gives byte-identical files");
  assert.deepEqual(rerun, firstRun, "the files are stable between runs");
  assert.deepEqual(otherPath, firstRun, "a repo at a different absolute path gives the same bytes");
});

test("snapshot_prints_ok_and_the_corpus_paths", () => {
  const repo = repoWithOpenUnitAndCommits();
  writeFileSync(join(repo.dir, "guide.md"), "guide\n");
  writeFileSync(join(repo.dir, ".pairingbuddy", "doc-config.json"), JSON.stringify({ in_repo_docs: ["guide.md"] }));

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const printed = JSON.parse(result.stdout);
  const corpus = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "corpus.json"), "utf8"));
  assert.equal(printed.ok, true, "the output says ok");
  assert.deepEqual(printed.paths, corpus.paths, "the printed paths are the corpus.json paths");
  assert.ok(printed.paths.includes("guide.md"), "the corpus names the configured doc");
});

test("corpus_nearest_capped_at_200_total_closest_first", () => {
  const near = Array.from({ length: 60 }, (_, i) => Array.from({ length: 5 }, (_, j) => `d${i}/s${j}.js`)).flat();
  const changedNear = Array.from({ length: 60 }, (_, i) => `d${i}/changed.js`);
  const tracked = [...near, ...changedNear, "lone/changed.js", "far.md"];
  // lone/changed.js has no sibling, so its closest file is the root one, one directory further out than any other path's.

  const nearest = nearestFiles(tracked, ["lone/changed.js", ...changedNear]);

  assert.equal(NEAREST_TOTAL_CAP, 200, "the total cap is 200");
  assert.equal(nearest.length, 200, "300 siblings are cut to 200");
  assert.equal(new Set(nearest).size, 200, "no file is counted twice");
  assert.ok(!nearest.includes("far.md"), "the root file, the furthest candidate, is the one that is cut");
  assert.ok(nearest.every((p) => p.startsWith("d")), "the 200 closest files are all same-directory siblings");
});

test("corpus_nearest_total_cap_keeps_the_per_path_cap", () => {
  const tracked = Array.from({ length: 8 }, (_, i) => `src/s${i}.js`);

  assert.equal(nearestFiles([...tracked, "src/changed.js"], ["src/changed.js"]).length, 5, "a lone changed path still gets 5");
});

test("snapshot_handles_a_file_name_with_a_space_and_a_non_ascii_character", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  writeFileSync(join(repo.dir, "docs", "older résumé.md"), "o\n");
  for (const args of [["add", "docs"], ["commit", "-q", "-m", "add older"], ["push", "-q", "origin", "main"]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);
  writeFileSync(join(repo.dir, "docs", "sibling note.md"), "s\n");
  for (const name of ["räksmörgås & more.js", "plain.js"]) writeFileSync(join(repo.dir, "docs", name), "1\n");
  for (const args of [["add", "docs"], ["commit", "-q", "-m", "add odd names"]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" });
  writeFileSync(join(repo.dir, "docs", "later é.md"), "2\n");
  for (const args of [["add", "docs"], ["commit", "-q", "-m", "add later"]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" });

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const runDir = join(repo.dir, ".pairingbuddy", "run");
  const changed = JSON.parse(readFileSync(join(runDir, "changed.json"), "utf8")).map(({ path }) => path);
  assert.deepEqual(changed, ["docs/later é.md", "docs/plain.js", "docs/räksmörgås & more.js", "docs/sibling note.md"], "changed.json holds the names raw, unquoted and sorted by code point");
  assert.match(readFileSync(join(runDir, "subject.diff"), "utf8"), /diff --git a\/docs\/räksmörgås & more\.js b\/docs\/räksmörgås & more\.js/, "subject.diff names the file unquoted");
  const printed = JSON.parse(result.stdout);
  assert.ok(printed.paths.includes("docs/older résumé.md"), "a tracked neighbour with a space and accents reaches the corpus unquoted");
});

test("corpus_sorts_by_code_point", () => {
  const astral = "docs/\u{1F600}.md";
  const bmp = "docs/\uFF5E.md";
  const tracked = [astral, bmp, "docs/changed.md"];

  const nearest = nearestFiles(tracked, ["docs/changed.md"]);

  assert.deepEqual(nearest, [bmp, astral], "U+FF5E sorts before U+1F600, as its code point does, though its UTF-16 unit sorts after");
});

test("snapshot_prints_ledger_task_type", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { taskType: "refactoring" } });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const printed = JSON.parse(result.stdout);
  assert.equal(printed.ok, true, "the output says ok");
  assert.ok(Array.isArray(printed.paths), "the output still carries the corpus paths");
  assert.equal(printed.taskType, "refactoring", "the printed taskType is the run ledger's taskType");
});

// Scenario: pb-snapshot-rolled-back. pb snapshot reports the rolledBack count derived from the run ledger
// Test case: snapshot-rolled-back-counts-active-stage-only
test("snapshot_rolled_back_counts_active_stage_only", () => {
  const rollback = (stage, item) => ({ key: buildKey({ stage, role: "fix", item, round: 2, attempt: 1 }), kind: "commit", ref: null, sha: "a".repeat(40), base: "b".repeat(40) });
  const rollbacks = [rollback("code-safety-net", "g1"), rollback("code-safety-net", "g2"), rollback("code-config", "g1")];
  const repo = makeRepo({
    openTask: true,
    remote: true,
    ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, fixes: { rollbacks } },
  });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const printed = JSON.parse(result.stdout);
  assert.equal(printed.rolledBack, 2, "rolledBack counts only the active stage's rollbacks");
});

// Test case: snapshot-rolled-back-zero-without-ledger
test("snapshot_rolled_back_zero_without_ledger", () => {
  const repo = repoWithOpenUnitAndCommits();

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const printed = JSON.parse(result.stdout);
  assert.equal(printed.rolledBack, 0, "with no run ledger rolledBack is 0");
});

// Test case: corpus-named-files. Files the task text names reach the corpus, so intake lenses can read them before anything changed.
test("named_files_match_tracked_paths_and_basenames_in_the_task_text", () => {
  const tracked = ["cart.py", "src/util/price.py", "src/other.py", "docs/notes.md", "lib/cart.py.bak"];
  const task = "Add order_total(lines) to `cart.py`: use src/other.py and price.py. Then see ./docs/notes.md.";

  const named = namedFiles(tracked, task);

  assert.deepEqual(named, ["cart.py", "docs/notes.md", "src/other.py", "src/util/price.py"], "repo-relative paths and bare basenames the task names, sorted; partial names do not match");
});

test("snapshot_corpus_holds_files_the_task_names_when_nothing_changed", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { task: "Add a line to a.txt: it returns 30.0" } });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const runDir = join(repo.dir, ".pairingbuddy", "run");
  assert.deepEqual(JSON.parse(readFileSync(join(runDir, "changed.json"), "utf8")), [], "nothing has changed yet");
  const corpus = JSON.parse(readFileSync(join(runDir, "corpus.json"), "utf8"));
  assert.ok(corpus.paths.includes("a.txt"), "the tracked file the task names is in the corpus");
});

// Test case: snapshot-records-untracked-at-start. The stage's untracked files are recorded, so a later rollback can tell
// the files a fix created from the ones that were already there.
test("snapshot_records_the_untracked_files_present_at_stage_start", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 2, startedAt: null } } });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);
  writeFileSync(join(repo.dir, "notes.txt"), "mine\n");

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const ledger = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
  assert.deepEqual(ledger.fixes.untrackedAtStart, { stage: "code-safety-net", attempt: 2, paths: ["notes.txt"] }, "the ledger records the stage attempt and its untracked files");
});

// Test case: snapshot-records-no-untracked-when-idle. With no active stage there is no attempt to tie the record to.
test("snapshot_records_no_untracked_files_without_an_active_stage", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "", status: "idle", runId: null, attempt: 0, startedAt: null } } });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);
  writeFileSync(join(repo.dir, "notes.txt"), "mine\n");

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const ledger = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
  assert.equal(ledger.fixes?.untrackedAtStart, undefined, "no record without a stage");
});

// Test case: snapshot-untracked-record-is-bounded. Past MAX_UNTRACKED_BASELINE files nothing is recorded.
test("snapshot_records_no_untracked_files_past_the_bound", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null } } });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);
  mkdirSync(join(repo.dir, "junk"));
  for (let i = 0; i <= 1000; i += 1) writeFileSync(join(repo.dir, "junk", `f${i}.txt`), "");

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const ledger = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
  assert.equal(ledger.fixes?.untrackedAtStart, undefined, "1001 untracked files are past the bound, so none is recorded");
});

// A unit whose diff is past Node's default 1 MB output buffer: 40 files of 3,000 lines each, about 2 MB of diff.
function repoWithBigDiff() {
  const repo = repoWithOpenUnitAndCommits();
  const lines = Array.from({ length: 3000 }, (_, i) => `line ${i} ${"x".repeat(10)}`).join("\n");
  for (let n = 0; n < 40; n += 1) writeFileSync(join(repo.dir, `big-${String(n).padStart(2, "0")}.txt`), `${lines}\n`);
  for (const args of [["add", "."], ["commit", "-q", "-m", "big change"]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" });
  return repo;
}

test("snapshot_survives_a_diff_past_the_default_output_buffer", () => {
  const repo = repoWithBigDiff();

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds on a big diff, stderr: ${result.stderr}`);
});

test("snapshot_cuts_a_big_subject_into_pieces_each_read_whole_and_lists_them", () => {
  const repo = repoWithBigDiff();

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const printed = JSON.parse(result.stdout);
  assert.ok(printed.pieces.length > 1, "the big diff is in several pieces");
  const pieces = printed.pieces.map((path) => readFileSync(join(repo.dir, path), "utf8"));
  for (const piece of pieces) {
    assert.ok(piece.split("\n").length <= PIECE_MAX_LINES + 1 && Buffer.byteLength(piece) <= PIECE_MAX_BYTES, "each piece fits one read");
  }
  const whole = execFileSync("git", ["-c", "core.quotepath=off", "diff", "--no-color", "--no-ext-diff", "--no-textconv", `${unitBase(repo)}..HEAD`], { cwd: repo.dir, env: env(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(pieces.join(""), whole, "together the pieces are the whole diff, nothing cut");
  const index = readFileSync(join(repo.dir, ".pairingbuddy", "run", "subject.diff"), "utf8");
  for (const path of printed.pieces) assert.ok(index.includes(path), `subject.diff names ${path}`);
  assert.match(index, /files? changed, \d+ insertions/, "and holds the diffstat");
});

test("snapshot_of_a_small_subject_is_one_piece_and_subject_diff_is_the_diff", () => {
  const repo = repoWithOpenUnitAndCommits();

  const printed = JSON.parse(pb(repo, "snapshot").stdout);

  assert.equal(printed.pieces.length, 1);
  const diff = readFileSync(join(repo.dir, ".pairingbuddy", "run", "subject.diff"), "utf8");
  assert.equal(readFileSync(join(repo.dir, printed.pieces[0]), "utf8"), diff);
});

test("snapshot_drops_the_pieces_of_an_earlier_snapshot", () => {
  const repo = repoWithBigDiff();
  const first = JSON.parse(pb(repo, "snapshot").stdout).pieces;
  execFileSync("git", ["reset", "-q", "--hard", "HEAD~1"], { cwd: repo.dir, env: env(), stdio: "ignore" });

  const second = JSON.parse(pb(repo, "snapshot").stdout).pieces;

  assert.equal(second.length, 1);
  for (const path of first.filter((p) => !second.includes(p))) assert.equal(existsSync(join(repo.dir, path)), false, `${path} is gone`);
});

// A task run in a unit whose earlier tasks ended: the review reads this task's commits, not the branch.
test("snapshot_in_a_task_run_reviews_only_the_task_s_own_commits", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null } } });
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
  const commit = (name) => {
    writeFileSync(join(repo.dir, name), `${name}\n`);
    for (const args of [["add", name], ["commit", "-q", "-m", `add ${name}`]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" });
  };
  commit("earlier-task.txt");
  const unitPath = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const unit = JSON.parse(readFileSync(unitPath, "utf8"));
  const earlierHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, encoding: "utf8" }).trim();
  writeFileSync(unitPath, JSON.stringify({ ...unit, tasks: [{ title: "Earlier task", headSha: earlierHead }] }));
  commit("this-task.txt");

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, `pb snapshot succeeds, stderr: ${result.stderr}`);
  const diff = readFileSync(join(repo.dir, ".pairingbuddy", "run", "subject.diff"), "utf8");
  assert.match(diff, /this-task\.txt/, "the task's own commit is reviewed");
  assert.doesNotMatch(diff, /earlier-task\.txt/, "the earlier task's commit is not");
  const changed = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "changed.json"), "utf8"));
  assert.deepEqual(changed.map(({ path }) => path), ["this-task.txt"]);
});

const unitBase = (repo) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8")).baseSha;

// A build that read the scenarios from before their fix built tests for cases the fix dropped (live, a Mend, 2026-12-16).
// The safety net's snapshot takes them off the task and names their code, so the net removes it before its review.
test("snapshot_in_the_safety_net_cuts_tests_for_cases_the_scenarios_fix_dropped", () => {
  const artifacts = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  const write = (repo, pbKey, content) => writeFileSync(join(artifacts(repo), `${pbKey}.json`), JSON.stringify({ pb_key: pbKey, ambiguity: "", ...content }));
  const cases = (...ids) => ({ scenarios: [{ scenario_id: "s", description: "the case", test_cases: ids.map((id) => ({ test_case_id: id, description: id })) }] });
  const row = (id, caseId) => ({ test_id: id, test_case_id: caseId, scenario_id: "s", runner_id: "fake", test_file: "test_built.py", test_function: id });
  const repo = makeRepo({
    openTask: true,
    remote: true,
    ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }] },
  });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);
  write(repo, "code-scenarios.enumerate-scenarios-and-test-cases.-.r2.a1", cases("kept", "dropped"));
  write(repo, "code-scenarios.fix.g1.r2.a1", cases("kept"));
  write(repo, "code-tdd.create-test-placeholders.-.r1.a1", { tests: [row("t_kept", "kept"), row("t_dropped", "dropped")] });
  writeFileSync(join(repo.dir, "test_built.py"), "def t_kept():\n    pass\n\ndef t_dropped():\n    pass\n");

  const printed = JSON.parse(pb(repo, "snapshot").stdout);

  assert.deepEqual(printed.cutPresent, [{ id: "t_dropped", test_file: "test_built.py", test_function: "t_dropped" }]);
  assert.deepEqual(repo.ledger().tests.cut.map(({ id, by }) => [id, by]), [["t_dropped", "pb"]]);
});

// The family lens judges the bug fix's family claim, which sits in a return among many in the artifacts folder: a lens on a
// build with no Glob cannot list that folder. pb writes the standing claim to a file of its own, in the corpus.
test("snapshot_of_a_bug_fix_writes_its_family_claim_for_the_family_lens", () => {
  const artifacts = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  const repo = makeRepo({
    openTask: true,
    remote: true,
    ledger: { taskType: "bug_fix", stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: [{ name: "code-scenarios", status: "done", attempt: 1 }] },
  });
  assert.equal(pb(repo, "unit", "open", "--type", "fix", "--slug", "x").code, 0);
  const family = [{ site: "the rename verb", why: "it trims the name the same way", test_case_ids: ["rename-empty"] }];
  const key = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";
  writeFileSync(join(artifacts(repo), `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", scenarios: [], family, family_none_reason: "" }));

  const printed = pbJson(pb(repo, "snapshot").stdout);

  assert.ok(printed.paths.includes(".pairingbuddy/run/family.json"), "the corpus lists the family claim");
  assert.deepEqual(JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "family.json"), "utf8")), { from: key, family, family_none_reason: "" });
});

// Any other task type has no family: no claim is written, and an old one is removed.
test("snapshot_of_another_task_type_writes_no_family_claim", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { taskType: "new_feature", stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null } } });
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "family.json"), "{}\n");

  const printed = pbJson(pb(repo, "snapshot").stdout);

  assert.equal(printed.paths.includes(".pairingbuddy/run/family.json"), false);
  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "family.json")), false);
});

// A cut test left in its file fails the full suite, so the safety net takes it out before its review.
test("snapshot_names_each_cut_test_still_in_its_file", () => {
  const selector = (id) => ({ runner_id: "fake", test_file: "test_cut.py", test_function: id });
  const cut = ["t_gone", "t_left"].map((id) => ({ id, reason: "already covered", at: "2026-01-01T00:00:00.000Z", selector: selector(id) }));
  const repo = makeRepo({ openTask: true, remote: true, ledger: { tests: { cut } } });
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  assert.equal(opened.code, 0, `setup: pb unit open, stderr: ${opened.stderr}`);
  writeFileSync(join(repo.dir, "test_cut.py"), "def t_left():\n    raise NotImplementedError\n");

  const printed = JSON.parse(pb(repo, "snapshot").stdout);

  assert.deepEqual(printed.cutPresent, [{ id: "t_left", test_file: "test_cut.py", test_function: "t_left" }]);
});

// The safety net runs the full suite with its first snapshot. A red one at this attempt is named, so the stage sends
// the run back to the build instead of spending fixes that would each fail on it.
// Both are said either way inside a run, and the decisive fields come before the path list, so a relay cut short loses
// the paths first.
for (const [name, attempt, passed, expected] of [
  ["a red full suite of this attempt", 1, false, { suiteRun: true, suiteRed: true }],
  ["a green full suite of this attempt", 1, true, { suiteRun: true, suiteRed: false }],
  ["a red full suite of an earlier attempt", 0, false, { suiteRun: false, suiteRed: false }],
]) {
  test(`snapshot_names_${name.replaceAll(" ", "_")}`, () => {
    const full = { stage: "code-safety-net", attempt, passed, red: false, runs: [{ argv: ["x"], exitCode: passed ? 0 : 1, timedOut: false, excerpt: "" }] };
    const repo = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, tests: { full } } });
    assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);

    const result = pb(repo, "snapshot");

    assert.equal(result.code, 0, result.stderr);
    const printed = pbJson(result.stdout);
    assert.deepEqual({ suiteRun: printed.suiteRun, suiteRed: printed.suiteRed }, expected);
    const keys = Object.keys(printed);
    assert.ok(keys.indexOf("suiteRed") < keys.indexOf("paths") && keys.indexOf("suiteRun") < keys.indexOf("paths"), `the decisive fields come before the paths: ${keys.join(", ")}`);
  });
}

test("snapshot_outside_a_run_says_nothing_of_a_suite", () => {
  const repo = makeRepo({ openTask: true, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
  const printed = pbJson(pb(repo, "snapshot").stdout);
  assert.equal(Object.hasOwn(printed, "suiteRun"), Object.hasOwn(printed, "suiteRed"));
});

// The build reviews no cycle on its own: the safety net is the one review of a task, so pb snapshot takes no arguments.
test("snapshot_takes_no_arguments_not_even_a_cycle", () => {
  const repo = repoWithOpenUnitAndCommits();

  const result = pb(repo, "snapshot", "--cycle", "t-one");

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /usage: pb snapshot/);
});

// Test case: snapshot-records-the-stage-subject. The pieces a stage attempt's review read are on record in the ledger, so
// the stage report, the pane and the HTML report rebuild the same coverage record the review used (pieceCoverage).
// A later safety-net round reviews only what changed since the HEAD the round before it reviewed, with that round's gaps.
test("snapshot_records_the_stage_attempt_s_pieces_and_head_and_a_later_round_reviews_only_what_changed_since", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 2, startedAt: null } } });
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
  const commit = (name) => {
    writeFileSync(join(repo.dir, name), `${name}\n`);
    for (const args of [["add", name], ["commit", "-q", "-m", `add ${name}`]]) execFileSync("git", args, { cwd: repo.dir, env: env(), stdio: "ignore" });
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, encoding: "utf8" }).trim();
  };
  const reviewed = commit("first-round.txt");
  const head = commit("since-then.txt");
  const path = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  const gap = { id: "edge-1", text: "the footer", from: { stage: "code-safety-net", attempt: 1, step: "fix" } };
  writeLedger(path, { ...repo.ledger(), tests: { edgeGaps: [gap] }, subjects: [{ stage: "code-safety-net", attempt: 1, pieces: [], head: reviewed }] });

  const first = pbJson(pb(repo, "snapshot").stdout);
  const again = pbJson(pb(repo, "snapshot").stdout);

  const diff = readFileSync(join(repo.dir, ".pairingbuddy", "run", "subject.diff"), "utf8");
  assert.match(diff, /since-then\.txt/);
  assert.doesNotMatch(diff, /first-round\.txt/, "the round before reviewed it");
  const earlier = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "earlier-round.json"), "utf8")).earlier;
  assert.equal(earlier.reviewedHead, reviewed);
  assert.deepEqual(earlier.gaps, [{ id: "edge-1", text: "the footer", built: false }]);
  assert.equal(again.paths[0], ".pairingbuddy/run/earlier-round.json");
  assert.deepEqual(repo.ledger().subjects.at(-1), { stage: "code-safety-net", attempt: 2, pieces: again.pieces, head }, "one record per stage attempt, the last snapshot's");
  assert.deepEqual(first.pieces, again.pieces);
});

test("snapshot_outside_a_stage_records_no_stage_subject", () => {
  const idle = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "", status: "idle", runId: null, attempt: 0, startedAt: null } } });
  assert.equal(pb(idle, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
  assert.equal(pb(idle, "snapshot").code, 0);
  assert.equal(JSON.parse(readFileSync(join(idle.dir, ".pairingbuddy", "run", "task", "ledger.json"), "utf8")).subjects, undefined);
});

// Live, 2026-12-16 (T8a Rework 1): after a base merge a rework's intake read the whole merged diff in 9 pieces, and the
// pieces pb recorded for intake made G:type ask the human over classification parts no reader was ever given. Live again:
// a one-line Mend's safety net reviewed the whole unit, base merges included. A task's review reads its own changes: its
// commits before the merge and its resolution of the merge's conflict, never what the base brought in, and only a review
// that splits has pieces on record.
test("snapshot_after_a_base_merge_mid_task_reads_the_task_s_own_changes_and_its_resolution_only", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "intake", status: "active", runId: "wf_1", attempt: 1, startedAt: null } } });
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
  const git = (...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
  const commit = (files, message) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(repo.dir, name), text);
    git("add", ...Object.keys(files));
    git("commit", "-q", "-m", message);
  };
  const unitPath = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const unit = JSON.parse(readFileSync(unitPath, "utf8"));
  commit({ "first-task.txt": "first\n", "a.txt": "task\n" }, "first task");
  writeFileSync(unitPath, JSON.stringify({ ...unit, tasks: [{ title: "first", headSha: git("rev-parse", "HEAD") }] }));
  commit({ "rework.txt": "rework\n" }, "rework");
  // The base moves on, and the task merges it in: a conflict in a.txt, committed marked as pb does, then mended.
  git("switch", "-q", "-c", "base-work", unit.baseSha);
  commit({ "from-base.txt": "base\n", "a.txt": "base\n" }, "base work");
  git("push", "-q", "origin", "base-work:main");
  git("switch", "-q", unit.branch);
  assert.throws(() => git("merge", "-q", "origin/main"));
  git("commit", "-q", "-a", "-m", "Merge base");
  commit({ "a.txt": "task and base\n" }, "mend");

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, result.stderr);
  const diff = readFileSync(join(repo.dir, ".pairingbuddy", "run", "subject.diff"), "utf8");
  assert.match(diff, /rework\.txt/, "the task's own commit is the subject");
  assert.match(diff, /^\+task and base$/m, "and its resolution of the conflict");
  assert.doesNotMatch(diff, /from-base\.txt|first-task\.txt/, "what the base brought in and the ended task are not");
  assert.equal(JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), "utf8")).subjects, undefined, "intake reads its subject as one");
});

// The review of the files resolved by hand in a base merge reads only those files, as the merge left them against git's
// own merge of its two parents (conflicts marked), whatever tasks ended since the merge.
test("snapshot_of_a_merge_review_reads_only_the_files_resolved_by_hand_against_git_s_own_merge", () => {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null } } });
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
  const git = (...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
  const commit = (files, message) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(repo.dir, name), text);
    git("add", ...Object.keys(files));
    git("commit", "-q", "-m", message);
  };
  const unitPath = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const unit = JSON.parse(readFileSync(unitPath, "utf8"));
  commit({ "a.txt": "task\n", "first-task.txt": "first\n" }, "first task");
  git("switch", "-q", "-c", "base-work", unit.baseSha);
  commit({ "from-base.txt": "base\n", "a.txt": "base\n" }, "base work");
  git("push", "-q", "origin", "base-work:main");
  git("switch", "-q", unit.branch);
  assert.throws(() => git("merge", "-q", "origin/main"));
  writeFileSync(join(repo.dir, "a.txt"), "task and base\n");
  git("commit", "-q", "-a", "-m", "Merge base, resolved by hand");
  const merge = git("rev-parse", "HEAD");
  commit({ "later-task.txt": "later\n" }, "a later task");
  writeFileSync(unitPath, JSON.stringify({ ...unit, tasks: [{ title: "later", headSha: git("rev-parse", "HEAD") }], baseMerges: [{ sha: merge, resolved: ["a.txt"] }] }));
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, taskType: "code_mend", task: `Mend 1 in x: review the files resolved by hand in the merge at ${merge.slice(0, 7)}` }));

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, result.stderr);
  const diff = readFileSync(join(repo.dir, ".pairingbuddy", "run", "subject.diff"), "utf8");
  assert.match(diff, /^-<<<<<<< /m, "git's own merge marked the conflict");
  assert.match(diff, /^\+task and base$/m, "the hand resolution is the subject");
  assert.doesNotMatch(diff, /from-base\.txt|first-task\.txt|later-task\.txt/, "nothing but the files resolved by hand");
  const changed = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "changed.json"), "utf8"));
  assert.deepEqual(changed.map(({ path }) => path), ["a.txt"]);
});

// A unit whose base merge left `file` conflicted, resolved by hand to `resolved`, in a merge review's safety net: the unit
// wrote `unitText` and the base `baseText` into it.
function mergeReviewRepo(file, { unitText, baseText, resolved }) {
  const repo = makeRepo({ openTask: true, remote: true, ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null } } });
  assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);
  const git = (...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
  const commit = (text, message) => {
    writeFileSync(join(repo.dir, file), text);
    git("add", file);
    git("commit", "-q", "-m", message);
  };
  const unitPath = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const unit = JSON.parse(readFileSync(unitPath, "utf8"));
  commit(unitText, "unit work");
  git("switch", "-q", "-c", "base-work", unit.baseSha);
  commit(baseText, "base work");
  git("push", "-q", "origin", "base-work:main");
  git("switch", "-q", unit.branch);
  assert.throws(() => git("merge", "-q", "origin/main"));
  writeFileSync(join(repo.dir, file), resolved);
  git("commit", "-q", "-a", "-m", "Merge base, resolved by hand");
  const merge = git("rev-parse", "HEAD");
  writeFileSync(unitPath, JSON.stringify({ ...unit, baseMerges: [{ sha: merge, resolved: [file] }] }));
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, taskType: "code_mend", task: `Mend 1 in x: review the files resolved by hand in the merge at ${merge.slice(0, 7)}` }));
  return { repo, merge };
}

// A lens has Read, Grep and Glob, and no git: the review of a base merge's files resolved by hand is given every version
// it compares, written by pb. For each file: the result the merge committed, its version at each parent, at the merge
// base, and git's own merge with conflict markers. The manifest is the corpus's first file, and the snapshot names it.
test("snapshot_of_a_merge_review_writes_each_file_s_versions_for_the_lenses_to_read", () => {
  const { repo, merge } = mergeReviewRepo("a.txt", { unitText: "a\nunit line\n", baseText: "a\nbase line\n", resolved: "a\nunit line\nbase line\n" });

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, result.stderr);
  const printed = pbJson(result.stdout);
  assert.equal(printed.mergeReview, ".pairingbuddy/run/merge-review.json", "the snapshot names the versions file");
  const manifest = JSON.parse(readFileSync(join(repo.dir, printed.mergeReview), "utf8"));
  assert.deepEqual(manifest.merges.map(({ merge: sha }) => sha), [merge], "a list of the merges under review");
  assert.equal(manifest.merges[0].files.length, 1);
  const [file] = manifest.merges[0].files;
  assert.equal(file.path, "a.txt");
  const read = (path) => readFileSync(join(repo.dir, path), "utf8");
  assert.equal(read(file.merged), "a\nunit line\nbase line\n", "the result the merge committed");
  assert.equal(read(file.parent1), "a\nunit line\n", "the unit's side");
  assert.equal(read(file.parent2), "a\nbase line\n", "what the base brought in");
  assert.equal(read(file.base), "a\n", "the merge base");
  assert.match(read(file.gitMerge), /^<<<<<<< /m, "git's own merge, its conflict marked");
  for (const path of [printed.mergeReview, file.merged, file.parent1, file.parent2, file.base, file.gitMerge]) assert.ok(printed.paths.includes(path), `the corpus lists ${path}`);
  assert.equal(printed.paths[0], printed.mergeReview, "the versions file is read first");
});

// A file the merge base does not have (added on both sides) has no version there: null, never a file read as empty.
test("snapshot_of_a_merge_review_names_no_version_where_the_merge_base_lacks_the_file", () => {
  const { repo } = mergeReviewRepo("added.txt", { unitText: "unit\n", baseText: "base\n", resolved: "unit\nbase\n" });

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, result.stderr);
  const [file] = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "merge-review.json"), "utf8")).merges[0].files;
  assert.equal(file.base, null, "the merge base has no such file");
  assert.equal(readFileSync(join(repo.dir, file.parent1), "utf8"), "unit\n");
  assert.equal(readFileSync(join(repo.dir, file.parent2), "utf8"), "base\n");
});

// One review covers every merge waiting on one: a merge made after its task was written (pb run open took the moved base
// in, with a file resolved by hand) joins it. Each merge's files are read against git's own merge of that merge's parents,
// and the manifest lists every merge with its files.
test("snapshot_of_a_merge_review_reads_every_unreviewed_merge_s_files_by_hand_the_later_one_joining", () => {
  const { repo, merge: first } = mergeReviewRepo("a.txt", { unitText: "a\nunit line\n", baseText: "a\nbase line\n", resolved: "a\nunit line\nbase line\n" });
  const git = (...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
  const unitPath = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const unit = JSON.parse(readFileSync(unitPath, "utf8"));
  writeFileSync(join(repo.dir, "b.txt"), "b\nunit\n");
  git("add", "b.txt");
  git("commit", "-q", "-m", "unit b");
  git("switch", "-q", "base-work");
  git("merge", "-q", "origin/main");
  writeFileSync(join(repo.dir, "b.txt"), "b\nbase\n");
  writeFileSync(join(repo.dir, "base-only.txt"), "base only\n");
  git("add", "b.txt", "base-only.txt");
  git("commit", "-q", "-m", "base b");
  git("push", "-q", "origin", "base-work:main");
  git("switch", "-q", unit.branch);
  assert.throws(() => git("merge", "-q", "origin/main"));
  writeFileSync(join(repo.dir, "b.txt"), "b\nunit\nbase\n");
  git("commit", "-q", "-a", "-m", "Merge base again, resolved by hand");
  const second = git("rev-parse", "HEAD");
  writeFileSync(unitPath, JSON.stringify({ ...unit, baseMerges: [...unit.baseMerges, { sha: second, resolved: ["b.txt"] }, { sha: "f".repeat(40), resolved: ["gone.txt"], reviewed: { head: "f".repeat(40) } }] }));

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, result.stderr);
  const manifest = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "merge-review.json"), "utf8"));
  assert.deepEqual(manifest.merges.map(({ merge }) => merge), [first, second], "the merge the title names, then the one that joined; never a reviewed one");
  assert.deepEqual(manifest.merges.map(({ files }) => files.map(({ path }) => path)), [["a.txt"], ["b.txt"]]);
  assert.equal(readFileSync(join(repo.dir, manifest.merges[1].files[0].parent2), "utf8"), "b\nbase\n");
  const diff = readFileSync(join(repo.dir, ".pairingbuddy", "run", "subject.diff"), "utf8");
  assert.match(diff, /^diff --git a\/a\.txt[\s\S]*^-<<<<<<< /m, "the first merge's hand resolution, against git's own merge");
  assert.match(diff, /^diff --git a\/b\.txt[\s\S]*^-<<<<<<< /m, "the second merge's hand resolution, against git's own merge");
  assert.doesNotMatch(diff, /base-only\.txt/, "nothing but the files resolved by hand");
  const changed = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "changed.json"), "utf8"));
  assert.deepEqual(changed.map(({ path }) => path).sort(), ["a.txt", "b.txt"]);
});

// Any other run leaves no versions behind from a merge review before it.
test("snapshot_of_another_run_names_no_merge_review_and_removes_an_old_one", () => {
  const repo = repoWithOpenUnitAndCommits();
  const runDir = join(repo.dir, ".pairingbuddy", "run");
  writeFileSync(join(runDir, "merge-review.json"), "{}\n");
  mkdirSync(join(runDir, "merge-review"), { recursive: true });
  writeFileSync(join(runDir, "merge-review", "old"), "old\n");

  const result = pb(repo, "snapshot");

  assert.equal(result.code, 0, result.stderr);
  assert.equal(pbJson(result.stdout).mergeReview, undefined);
  assert.equal(existsSync(join(runDir, "merge-review.json")), false);
  assert.equal(existsSync(join(runDir, "merge-review")), false);
});

// A follow-up's scope is the files its carried findings name (Gap 15): the safety net's fixer works only there.
test("snapshot_of_a_follow_up_names_its_scope_and_another_unit_names_none", () => {
  const repo = repoWithOpenUnitAndCommits();
  const unitPath = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const reworkPath = join(repo.dir, ".pairingbuddy", "run", "rework-ledger.json");
  assert.equal(pbJson(pb(repo, "snapshot").stdout).followUpScope, undefined, "a unit that follows nothing has no scope");
  writeFileSync(unitPath, JSON.stringify({ ...JSON.parse(readFileSync(unitPath, "utf8")), unit: "T1a follow-up" }));
  const carried = [{ file: "src/a.mjs", words: [], class: "messy", gist: "drops routeBack (src/a.mjs:3; contracts/x.schema.json)" }];
  writeFileSync(reworkPath, JSON.stringify({ units: { T1a: { entries: [], followUp: "T1a follow-up", carried }, "T1a follow-up": { of: "T1a" } } }));

  const printed = pbJson(pb(repo, "snapshot").stdout);

  assert.deepEqual(printed.followUpScope, ["src/a.mjs", "contracts/x.schema.json"]);
});
