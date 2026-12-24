// Shared harness for tests that drive the real pb CLI in a temp git repo with a real ledger. Temp dirs are removed when
// the importing test file finishes. HOME and XDG_CONFIG_HOME point at an empty dir, so no user config leaks in.
import "./isolated-tmpdir.mjs";
import { after } from "node:test";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { lensRow, writeCleanLensReturn } from "./lens-return-fixture.mjs";
import { baseLedger, withIntake } from "./ledger-fixture.mjs";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
// The attempt every default ledger stage is on; tests build their artifact keys from it.
export const ATTEMPT = 2;
// The one runner in the repo's test-config.json. It has no selector_template, on purpose.
export const RUNNER_WITHOUT_SELECTOR = "fake";
const TEST_CONFIG = JSON.stringify({ source_directory: ".", runners: { [RUNNER_WITHOUT_SELECTOR]: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: RUNNER_WITHOUT_SELECTOR });
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function makeDir(prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

const NO_HOME = makeDir("pb-no-home-");

export const env = (extra = {}) => ({ ...process.env, ...ISOLATED_GIT, HOME: NO_HOME, XDG_CONFIG_HOME: NO_HOME, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", PAIRINGBUDDY_SOLO: "", ...extra });

// The seed repo, with or without a bare origin: built with git once per test process, then copied by every makeRepo, so
// a test file pays for git init once. The seed holds only git's part; the .pairingbuddy/ files are each call's own.
const seeds = new Map();

function seedRepo(remote) {
  if (!seeds.has(remote)) seeds.set(remote, buildSeed(remote));
  return seeds.get(remote);
}

function buildSeed(remote) {
  const dir = makeDir("pb-seed-");
  const remoteDir = remote ? makeDir("pb-seed-remote-") : null;
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: env(), stdio: "ignore" });
  git("init", "-q", "-b", remote ? "main" : "feature");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(dir, "a.txt"), "a\n");
  git("add", "a.txt");
  if (remote) {
    writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
    git("add", ".gitignore");
  }
  git("commit", "-q", "-m", "seed");
  if (remote) {
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", remoteDir], { env: env(), stdio: "ignore" });
    git("remote", "add", "origin", remoteDir);
    git("push", "-q", "-u", "origin", "main");
    git("remote", "set-head", "origin", "main");
  }
  return { dir, remoteDir };
}

// A new temp dir holding a copy of the repo build(dir) makes, built once per key in a test process. For test files with a
// repo setup of their own: the git part (init, the seed commit) goes in build, the rest stays per test.
const seededDirs = new Map();
export function seededDir(key, build) {
  if (!seededDirs.has(key)) {
    const dir = makeDir("pb-seed-");
    build(dir);
    seededDirs.set(key, { dir, remoteDir: null });
  }
  return copyDirs(seededDirs.get(key)).dir;
}

// A copy of a repo and its bare remote in new temp dirs. Every text file outside git's object store that names the old
// paths (the origin url in .git/config, pb's records of the remote) names the copy's instead.
export function copyDirs(from) {
  const dir = makeDir("pb-stop-code-");
  cpSync(from.dir, dir, { recursive: true, mode: constants.COPYFILE_FICLONE });
  const remoteDir = from.remoteDir === null ? null : makeDir("pb-remote-");
  if (remoteDir !== null) cpSync(from.remoteDir, remoteDir, { recursive: true, mode: constants.COPYFILE_FICLONE });
  renamePaths(dir, [[from.dir, dir], ...(remoteDir === null ? [] : [[from.remoteDir, remoteDir]])]);
  return { dir, remoteDir };
}

// A fixture builder that runs once per option set in a test process; every call returns a copy of what it built. The
// built value holds its repo as `repo` (a makeRepo value); any string in the value that names a path in the built repo or
// its remote names the copy's instead.
export function builtOnce(build) {
  const built = new Map();
  return (options = {}) => {
    const key = JSON.stringify(options);
    if (!built.has(key)) built.set(key, build(options));
    const value = built.get(key);
    const { dir, remoteDir } = copyDirs(value.repo);
    const renames = [[value.repo.dir, dir], ...(remoteDir === null ? [] : [[value.repo.remoteDir, remoteDir]])];
    const repo = { ...renamedStrings(value.repo, renames), dir, remoteDir, ledger: () => readLedger(join(dir, ".pairingbuddy", "run", "task", "ledger.json")) };
    return { ...renamedStrings({ ...value, repo: null }, renames), repo };
  };
}

function renamedStrings(value, renames) {
  if (typeof value === "string") return renames.reduce((current, [from, to]) => current.replaceAll(from, to), value);
  if (Array.isArray(value)) return value.map((item) => renamedStrings(item, renames));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item !== "function").map(([name, item]) => [name, renamedStrings(item, renames)]));
}

function renamePaths(dir, renames) {
  for (const name of readdirSync(dir, { recursive: true })) {
    if (name.startsWith(join(".git", "objects"))) continue;
    const path = join(dir, name);
    if (!statSync(path).isFile()) continue;
    const text = readFileSync(path, "utf8");
    if (text.includes("\0")) continue;
    const renamed = renames.reduce((current, [from, to]) => current.replaceAll(from, to), text);
    if (renamed !== text) writeFileSync(path, renamed);
  }
}

// openTask: false leaves the repo with no task in flight, so `pb run open` starts from a fresh repo.
// remote: true gives the repo a local bare origin with its default branch "main" pushed and refs/remotes/origin/HEAD set;
// configGlobs writes .pairingbuddy/git-config.json with those config_globs; left out, there is no such file.
// .pairingbuddy/ is git-ignored there, so only real changes make the tree dirty. The bare repo's path is returned as remoteDir.
export function makeRepo({ ledger = {}, openTask = true, remote = false, configGlobs } = {}) {
  const { dir, remoteDir } = copyDirs(seedRepo(remote));
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), TEST_CONFIG);
  if (configGlobs) writeFileSync(join(dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ config_globs: configGlobs }));
  const ledgerPath = join(taskDir, "ledger.json");
  // The run is past intake: a done intake first in its stages and G:type passed, whatever stages and gates the test names.
  writeLedger(ledgerPath, withIntake({
    ...baseLedger(),
    configHash: createHash("sha256").update(TEST_CONFIG).digest("hex"),
    stage: { name: "code-config", status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null },
    stages: [],
    ...ledger,
  }));
  if (!openTask) rmSync(taskDir, { recursive: true, force: true });
  return { dir, remoteDir, ledger: () => readLedger(ledgerPath) };
}

// Like pb, with extra environment variables (for example PAIRINGBUDDY_GATE_POLICY=auto).
export function pbWithEnv(repo, extraEnv, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", timeout: 30_000, env: env(extraEnv) });
  return { code: status, stdout, stderr };
}

export const pb = (repo, ...args) => pbWithEnv(repo, {}, ...args);

// Writes content to docs/plan.md in the repo, creating docs/ when needed. git ignores it, as pb needs of a plan it writes
// into (docs/plans/ in pb's own repo).
export function writePlan(repo, content) {
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  ignorePlan(repo.dir, "docs/plan.md");
  writeFileSync(join(repo.dir, "docs", "plan.md"), content);
}

// Has git ignore a plan path through the repo's own exclude file, so the tree stays clean.
export function ignorePlan(dir, path) {
  const exclude = join(dir, ".git", "info", "exclude");
  mkdirSync(join(dir, ".git", "info"), { recursive: true });
  const text = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
  if (!text.split("\n").includes(path)) writeFileSync(exclude, `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${path}\n`);
}

// Records a clean lens return for every lens of the stage's row for the task type, at the stage's current attempt, so a
// stage whose lenses are not under test reaches an auto-pass gate rather than reporting its lenses uncovered.
export function recordCleanLensReturns(repo, stage, taskType, attempt) {
  for (const { name } of lensRow(stage, taskType).lenses) writeCleanLensReturn(join(repo.taskDir, "artifacts"), stage, name, attempt);
}

// Pushes a new commit to main on the bare remote from a throwaway second clone, as someone else moving origin/main, and
// returns the new tip. content null deletes the file instead. The clone is removed afterwards.
export function pushFromSecondClone(repo, file, content = `${file}\n`) {
  const clone = realpathSync(mkdtempSync(join(tmpdir(), "pb-clone-")));
  try {
    const cloneGit = (...args) => execFileSync("git", args, { cwd: clone, env: env(), encoding: "utf8" }).trim();
    execFileSync("git", ["clone", "-q", repo.remoteDir, clone], { env: env(), stdio: "ignore" });
    cloneGit("config", "user.name", "Other");
    cloneGit("config", "user.email", "other@example.com");
    if (content === null) cloneGit("rm", "-q", file);
    else {
      writeFileSync(join(clone, file), content);
      cloneGit("add", file);
    }
    cloneGit("commit", "-q", "-m", `${content === null ? "remove" : "add"} ${file}`);
    cloneGit("push", "-q", "origin", "main");
    return cloneGit("rev-parse", "HEAD");
  } finally {
    rmSync(clone, { recursive: true, force: true });
  }
}

// A unit open on a repo with a bare origin, with two commits on its branch (the first adds fake.mjs, the test-config runner,
// so the tree stays clean), unit.json recording them and two tasks (headSha: the old baseSha, then the second commit) whose
// full suite passed at the old HEAD, then origin/main moved and the branch rebased onto it with `git rebase --onto`, as the
// human would (reconcile: "merge" merges origin/main into the branch instead). secondFileContent is the content of the second
// commit's file. suiteExitCode is the exit code of fake.mjs, so the full suite at the new HEAD passes (0) or fails.
// Returns the repo, the unit.json path, the unit as written before the rebase (unitBefore) and the old and new shas.
// `pb unit status` has not run yet.
export function rebasedUnitRepo({ suiteExitCode = 0, reconcile = "rebase", secondFileContent = "b\n" } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  const git = (...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");
  if (opened.code !== 0) throw new Error(`unit open failed: ${opened.stderr}${opened.stdout}`);
  const unitFile = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const unit = JSON.parse(readFileSync(unitFile, "utf8"));
  const oldBase = unit.baseSha;
  const commit = (file, content) => {
    writeFileSync(join(repo.dir, file), content);
    git("add", file);
    git("commit", "-q", "-m", `add ${file}`);
    return git("rev-parse", "HEAD");
  };
  const oldFirst = commit("fake.mjs", `process.exit(${suiteExitCode});\n`);
  const oldSecond = commit("b.txt", secondFileContent);
  const suite = { passed: true, head: oldSecond };
  const task = (title, headSha) => ({ title, stages: [], gateSources: {}, lenses: {}, headSha, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: suite });
  const tasks = [task("first", oldBase), task("second", oldSecond)];
  const unitBefore = { ...unit, tasks, commits: [oldFirst, oldSecond] };
  writeFileSync(unitFile, `${JSON.stringify(unitBefore, null, 2)}\n`);
  const newMain = pushFromSecondClone(repo, "other.txt");
  git("fetch", "-q", "origin");
  if (reconcile === "merge") git("merge", "--no-ff", "-q", "-m", "merge origin/main", "origin/main");
  else if (reconcile === "rebase") git("rebase", "--onto", "origin/main", oldBase, unit.branch);
  return { repo, unitFile, unitBefore, branch: unit.branch, oldBase, oldFirst, oldSecond, newMain, newFirst: git("rev-parse", "HEAD~1"), newSecond: git("rev-parse", "HEAD") };
}
