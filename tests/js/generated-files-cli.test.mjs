// Generated files over real git (the rules: generated-files.test.mjs). The repo declares one generator in git-config.json:
// gen.mjs writes out/all.txt from src/*.txt, and its --check exits 1 when that file is stale. A base merge whose only
// conflict is in out/all.txt is settled by pb: the output rebuilt from the merged sources, no Mend. A source conflict
// beside it leaves only the source for the Mend, whose commit takes the rebuilt output too. A take-in that comes in
// clean with a stale output gets it rebuilt in one commit after it, as does an output left stale before a full suite; a
// generator that fails is recorded as a failed suite naming it. A prose conflict beside an output takes the light route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readLedger } from "../../shared-node/ledger.mjs";
import { env, makeRepo, pb } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const ok = (result) => {
  assert.equal(result.code, 0, outputOf(result));
  return JSON.parse(result.stdout);
};
const action = (repo) => ok(pb(repo, "status", "--action")).action;
const read = (repo, file) => readFileSync(join(repo.dir, file), "utf8");

const GEN = [
  'import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";',
  'const all = readdirSync("src").sort().map((name) => readFileSync(`src/${name}`, "utf8")).join("");',
  'if (process.argv.includes("--check")) {',
  '  let now = null;',
  '  try { now = readFileSync("out/all.txt", "utf8"); } catch {}',
  "  process.exit(now === all ? 0 : 1);",
  "}",
  'mkdirSync("out", { recursive: true });',
  'writeFileSync("out/all.txt", all);',
  "",
].join("\n");
const GENERATED = [{ command: "node gen.mjs", check: "node gen.mjs --check", outputs: ["out/*.txt"] }];

const writeFiles = (dir, files) => {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
};

// Commits files on origin/main from a throwaway clone, as someone else moving the base.
function pushToBase(repo, files) {
  const clone = realpathSync(mkdtempSync(join(tmpdir(), "pb-clone-")));
  try {
    const cloneGit = (...args) => execFileSync("git", args, { cwd: clone, env: env(), encoding: "utf8" }).trim();
    execFileSync("git", ["clone", "-q", repo.remoteDir, clone], { env: env(), stdio: "ignore" });
    cloneGit("config", "user.name", "Other");
    cloneGit("config", "user.email", "other@example.com");
    writeFiles(clone, files);
    cloneGit("add", "-A");
    cloneGit("commit", "-q", "-m", "base moves");
    cloneGit("push", "-q", "origin", "main");
  } finally {
    rmSync(clone, { recursive: true, force: true });
  }
}

// A chore unit on a repo with the generator, whose one finished task committed `ours`; origin/main then committed
// `theirs`. pb unit status has not run yet.
function unitBehind({ ours, theirs }) {
  const repo = makeRepo({ openTask: false, remote: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ generated: GENERATED }));
  writeFiles(repo.dir, { "gen.mjs": GEN, "fake.mjs": "process.exit(0);\n", "src/a.txt": "a1\n", "src/b.txt": "b1\n", "out/all.txt": "a1\nb1\n", "README.md": "readme\n" });
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "the generator");
  git(repo, "push", "-q", "origin", "main");
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFiles(repo.dir, ours);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), tasks: [task], commits: [own] }, null, 2)}\n`);
  pushToBase(repo, theirs);
  return repo;
}

test("only a generated file conflicts: pb takes a side, rebuilds it from the merged sources and commits the merge, with no Mend", () => {
  const repo = unitBehind({ ours: { "src/a.txt": "a2\n", "out/all.txt": "a2\nb1\n" }, theirs: { "src/b.txt": "b2\n", "out/all.txt": "a1\nb2\n" } });

  const status = ok(pb(repo, "unit", "status"));

  assert.equal(status.conflictsLeft, undefined, JSON.stringify(status));
  assert.equal(read(repo, "out/all.txt"), "a2\nb2\n");
  assert.equal(git(repo, "log", "-1", "--format=%P").split(" ").length, 2, "HEAD is the merge");
  assert.equal(git(repo, "status", "--porcelain"), "");
  assert.equal(readUnit(repo).mergeConflicts, undefined, "no conflict is recorded");
  assert.doesNotMatch(action(repo), /Mend|conflict/);
});

test("a source conflict beside a generated one: only the source is the Mend's, and its commit takes the rebuilt output", () => {
  const repo = unitBehind({ ours: { "src/a.txt": "a-ours\n", "out/all.txt": "a-ours\nb1\n" }, theirs: { "src/a.txt": "a-theirs\n", "out/all.txt": "a-theirs\nb1\n" } });

  const status = ok(pb(repo, "unit", "status"));

  assert.deepEqual(status.conflictsLeft, ["src/a.txt"]);
  assert.deepEqual(readUnit(repo).mergeConflicts.map(({ files }) => files), [["src/a.txt"]]);
  assert.doesNotMatch(read(repo, "out/all.txt"), /<<<<<<<|>>>>>>>/);
  ok(pb(repo, "run", "open", "--kind", "code"));
  writeFileSync(join(repo.dir, "src/a.txt"), "a-both\n");
  ok(pb(repo, "unit", "status"));
  assert.match(git(repo, "log", "-1", "--format=%s"), /^fix: Resolve the conflicts the base merge left at /);
  assert.deepEqual(git(repo, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), ["out/all.txt", "src/a.txt"]);
  assert.equal(read(repo, "out/all.txt"), "a-both\nb1\n");
  assert.equal(git(repo, "status", "--porcelain"), "");
});

test("the Mend's commit takes every tracked change since the merge and names an untracked file it leaves", () => {
  const repo = unitBehind({ ours: { "src/a.txt": "a-ours\n" }, theirs: { "src/a.txt": "a-theirs\n" } });
  ok(pb(repo, "unit", "status"));
  ok(pb(repo, "run", "open", "--kind", "code"));
  writeFileSync(join(repo.dir, "src/a.txt"), "a-both\n");
  writeFileSync(join(repo.dir, "README.md"), "readme, fixed for the merge\n");
  writeFileSync(join(repo.dir, "scratch.txt"), "notes\n");

  const status = ok(pb(repo, "unit", "status"));

  assert.deepEqual(git(repo, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), ["README.md", "out/all.txt", "src/a.txt"]);
  assert.deepEqual(status.mendLeft?.files, ["scratch.txt"], JSON.stringify(status));
  assert.equal(git(repo, "status", "--porcelain"), "?? scratch.txt");
});

test("an output left uncommitted after the Mend's commit is named as the next step and committed by pb unit status", () => {
  const repo = unitBehind({ ours: { "src/a.txt": "a-ours\n" }, theirs: { "src/a.txt": "a-theirs\n" } });
  ok(pb(repo, "unit", "status"));
  ok(pb(repo, "run", "open", "--kind", "code"));
  // An older pb committed only the marked file and left the rebuilt output in the tree.
  writeFileSync(join(repo.dir, "src/a.txt"), "a-both\n");
  git(repo, "commit", "-q", "-m", "fix: Resolve the conflicts", "--", "src/a.txt");
  writeFileSync(join(repo.dir, "out/all.txt"), "a-both\nb1\n");

  assert.match(action(repo), /not committed yet/);
  ok(pb(repo, "unit", "status"));

  assert.deepEqual(git(repo, "show", "--name-only", "--format=", "HEAD").split("\n"), ["out/all.txt"]);
  assert.equal(git(repo, "status", "--porcelain"), "");
  assert.ok(readLedger(ledgerPath(repo)).commits.includes(git(repo, "rev-parse", "HEAD")), "the run records the commit");
});

test("a base that comes in clean with a stale output: pb rebuilds it in one commit of its own after the merge, recorded as the unit's", () => {
  const repo = unitBehind({ ours: { "src/a.txt": "a2\n", "out/all.txt": "a2\nb1\n" }, theirs: { "src/b.txt": "b2\n" } });

  const status = ok(pb(repo, "unit", "status"));

  assert.equal(status.conflictsLeft, undefined, JSON.stringify(status));
  assert.deepEqual(status.rebuilt?.files, ["out/all.txt"], JSON.stringify(status));
  assert.match(git(repo, "log", "-1", "--format=%s"), /^chore: Rebuild the generated files/);
  assert.equal(git(repo, "log", "-1", "--format=%P", "HEAD~1").split(" ").length, 2, "the merge is git's own, right under the rebuild");
  assert.deepEqual(git(repo, "show", "--name-only", "--format=", "HEAD").split("\n"), ["out/all.txt"]);
  assert.equal(git(repo, "show", "HEAD:out/all.txt"), "a2\nb2");
  assert.ok(readUnit(repo).commits.includes(git(repo, "rev-parse", "HEAD")), "the unit records the rebuild, so nothing adopts it as a human's");
  assert.equal(git(repo, "status", "--porcelain"), "");
});

test("an output a commit left stale mid-task: pb test --full rebuilds it in one commit of its own first, and passes", () => {
  const repo = unitBehind({ ours: { "src/a.txt": "a2\n", "out/all.txt": "a2\nb1\n" }, theirs: { "README.md": "base\n" } });
  ok(pb(repo, "run", "open", "--kind", "code"));
  // The suite holds the generator's sync check; a task's commit changed a source and left the output behind.
  writeFiles(repo.dir, { "fake.mjs": 'import { spawnSync } from "node:child_process";\nprocess.exit(spawnSync("node", ["gen.mjs", "--check"]).status);\n', "src/b.txt": "b3\n" });
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "a task's own change");

  const full = ok(pb(repo, "test", "--full"));

  assert.equal(full.passed, true, JSON.stringify(full));
  assert.match(git(repo, "log", "-1", "--format=%s"), /^chore: Rebuild the generated files/);
  assert.equal(git(repo, "show", "HEAD:out/all.txt"), "a2\nb3");
  assert.equal(full.head, git(repo, "rev-parse", "HEAD"), "the suite ran on the rebuilt HEAD");
  assert.ok(readLedger(ledgerPath(repo)).commits.includes(git(repo, "rev-parse", "HEAD")), "the run records the rebuild");
  assert.equal(git(repo, "status", "--porcelain"), "");
});

test("a generator that fails after a take-in: the outputs stay as the merge left them and the failure is recorded and named for a Mend", () => {
  const broken = 'process.stderr.write("gen: cannot read src\\n");\nprocess.exit(1);\n';
  const repo = unitBehind({ ours: { "src/a.txt": "a2\n", "out/all.txt": "a2\nb1\n" }, theirs: { "src/b.txt": "b2\n", "gen.mjs": broken } });

  const status = ok(pb(repo, "unit", "status"));

  assert.match(JSON.stringify(status.generatorFailed), /node gen\.mjs: gen: cannot read src/);
  const suite = readUnit(repo).rebaseSuite;
  assert.equal(suite.passed, false);
  assert.equal(suite.head, git(repo, "rev-parse", "HEAD"));
  assert.deepEqual(suite.failing.map(({ runner, failures }) => [runner, failures]), [["generator", ["node gen.mjs"]]]);
  assert.equal(git(repo, "log", "-1", "--format=%P").split(" ").length, 2, "HEAD is the merge, nothing rebuilt on top");
  assert.equal(git(repo, "status", "--porcelain"), "");
});

test("a prose conflict beside a generated one: the Mend is the prose's alone and takes the light route", () => {
  const repo = unitBehind({ ours: { "README.md": "ours\n", "src/a.txt": "a2\n", "out/all.txt": "a2\nb1\n" }, theirs: { "README.md": "theirs\n", "src/b.txt": "b2\n", "out/all.txt": "a1\nb2\n" } });

  assert.deepEqual(ok(pb(repo, "unit", "status")).conflictsLeft, ["README.md"]);
  ok(pb(repo, "run", "open", "--kind", "code"));

  assert.equal(readLedger(ledgerPath(repo)).taskType, "conflict_mend");
});

test("a generated declaration pb cannot use is refused where pb loads the config", () => {
  const repo = unitBehind({ ours: { "src/a.txt": "a2\n" }, theirs: { "src/b.txt": "b2\n" } });
  writeFileSync(join(repo.dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ generated: [{ command: "node gen.mjs" }] }));

  const status = pb(repo, "unit", "status");

  assert.equal(status.code, 1, outputOf(status));
  assert.match(outputOf(status), /generated\[0\] needs outputs/);
});
