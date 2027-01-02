// pb checkpoint: what a step may commit and how. The step fixes the type, the artifact supplies only the subject and
// the paths, and git runs with no shell. A model wrote the artifact, so nothing in it is trusted. Node built-ins only.
import { spawnSync } from "node:child_process";
import { OUTPUT_MAX_BUFFER } from "./output-buffer.mjs";
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, basename, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";

import { headFromFiles } from "./git-files.mjs";
import { parseKey } from "./keys.mjs";
import { isTestPath } from "./related-tests.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";
import { stagePaths } from "./stage-paths.mjs";
import { leftoverText, renameLeftovers } from "./rename-leftovers.mjs";
import { LEADING_KEY, branchIssueKey } from "./branch-key.mjs";

// config and fix exist to change something, so their return must account for any change that is not there
// (provesChange). tests says what must run before the commit: the whole suite on its fast tier (full: config, which
// changes how every test runs; mend runs the full suite itself), the full suite with its slow tier (suite: docs, the
// safety net's last change, whose record the stage's own full run keeps), the test files the change reaches (narrow: a
// fix, a refactoring step, never the whole suite: test-run.mjs narrowPlans), the one test the key names, or nothing,
// since a placeholder proves nothing (a spike unit runs no tests either: exploratory code proves nothing). item says what a key carries: a test when its step
// works on one test's cycle, a group (fix), a step (refactor-step) or a unit (spike-unit); left out when it carries none. refactor-step and fix are typed by the paths they touched (typeOfPaths, D16).
// refactor-step is one step of a refactoring task:
// one fix group, typed by its paths, proved by the tests it reaches; the safety net's full suite proves the whole task.
// writesDiff makes pb save the fix commit's diff after it lands.
export const REFACTOR_CODE_ROLE = "refactor-code";
export const REFACTOR_TESTS_ROLE = "refactor-tests";
const REFACTOR_ROLES = [REFACTOR_CODE_ROLE, REFACTOR_TESTS_ROLE];
const STEPS = {
  config: { type: "chore", roles: ["apply-config-change"], provesChange: true, tests: "full" },
  docs: { type: "docs", roles: ["update-documentation"], provesChange: false, tests: "suite" },
  placeholders: { type: "test", roles: ["create-test-placeholders"], provesChange: false, tests: "none" },
  cut: { type: "test", roles: [REFACTOR_TESTS_ROLE], provesChange: true, tests: "none" },
  red: { type: "test", roles: ["implement-tests"], provesChange: false, tests: "selected", item: "test" },
  green: { types: { bug_fix: "fix", new_feature: "feat" }, roles: ["implement-code"], provesChange: false, tests: "selected", item: "test" },
  fix: { typeOfPaths: true, writesDiff: true, roles: ["fix"], provesChange: true, tests: "narrow", item: "group" },
  // A build sent back for a red suite mends the failing tests, outside the task too (a shared fixture its RED rewrote).
  mend: { type: "fix", roles: ["implement-code", "implement-tests"], provesChange: true, tests: "full" },
  "refactor-step": { typeOfPaths: true, roles: REFACTOR_ROLES, provesChange: true, tests: "narrow", item: "step", taskTypes: ["refactoring"] },
  "spike-unit": { type: "chore", roles: ["explore-spike-unit"], provesChange: false, tests: "none", item: "unit", taskTypes: ["spike"] },
  "spike-doc": { type: "docs", roles: ["document-spike", "fix"], provesChange: false, tests: "none", taskTypes: ["spike"], verb: "spike write" },
};
const STATE_DIRECTORY = ".pairingbuddy";
const REFUSED_DIRECTORIES = [STATE_DIRECTORY, ".git"];
const TYPE_PREFIX = /^(?:feat|fix|docs|chore|test|refactor|style|perf|ci|build|revert)(?:\([^)]*\))?!?:\s*/i;
const BREAKS_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/u;
// Git writes the commit only after every hook has passed, so this line can only mean signing or the object store.
const WRITE_FAILED = "fatal: failed to write commit object";
const COMMIT_TIMEOUT_MS = 300_000;
const REASON_CHARS = 500;

export class CheckpointRefused extends Error {}
// A failure that needs a human: the verb records it as the run's stop.
export class CheckpointStopped extends Error {}

// GREEN changed the test's own file, which only RED writes. pb may send the test back to RED for it.
export class OwnTestFileChanged extends CheckpointRefused {}

// A step listed files outside the place it may change (the test directory, a spike unit's working_directory), which it
// can never commit. paths names them all.
export class OutsideStepScope extends CheckpointRefused {
  constructor(message, paths) {
    super(message);
    this.paths = paths;
  }
}

// A commit the repo's own hook refused (a lint or format check), with the hook's output. Other steps stop on it; a fix
// group treats it like a red suite, since the fixer's change is what the hook refused.
export class CommitHookRefused extends CheckpointStopped {
  constructor(message, output) {
    super(message);
    this.output = output;
  }
}

export const checkpointSteps = () => Object.keys(STEPS);
// The steps the generic checkpoint verb runs: a step with a verb of its own is written by that verb.
export const checkpointVerbSteps = () => Object.keys(STEPS).filter((step) => STEPS[step].verb === undefined);
// The conventional-commit type of a step that has one fixed type.
export const stepCommitType = (step) => STEPS[step].type;
// What a step runs before its commit (see STEPS).
export const stepTests = (step) => STEPS[step].tests;
// The roles whose returns a step takes.
export const stepRoles = (step) => STEPS[step].roles;

export function isKey(text) {
  try {
    parseKey(text);
    return true;
  } catch {
    return false;
  }
}

// The words after "pb rollback": an optional --artifact, an optional --unjudged (nothing could judge the fix, so it needs
// no verdict and no red run), then --from <key>, in that order. Returns the form and key, or null for any other shape, so
// pb and the gate accept exactly the same commands.
export function parseRollbackArgs(args) {
  let rest = args;
  const artifactForm = rest[0] === "--artifact";
  if (artifactForm) rest = rest.slice(1);
  const unjudged = rest[0] === "--unjudged";
  if (unjudged) rest = rest.slice(1);
  if (rest.length !== 2 || rest[0] !== "--from" || !isKey(rest[1])) return null;
  return { artifactForm, unjudged, key: rest[1] };
}

export const isCheckpointCall = (step, key) => Object.hasOwn(STEPS, step) && STEPS[step].verb === undefined && isKey(key);

const rolesText = (step) => STEPS[step].roles.join(" or ");

// Whether a step runs for this task type. A step with no list runs for any.
export const stepRunsFor = (step, taskType) => STEPS[step].taskTypes === undefined || STEPS[step].taskTypes.includes(taskType);

export const typesByPaths = (step) => STEPS[step].typeOfPaths === true;
export const writesDiff = (step) => STEPS[step].writesDiff === true;
// A step whose key carries an item: a test, a group (fix) or a step (refactor-step).
const namesItem = (step) => STEPS[step].item !== undefined;
export const taskTypesOfStep = (step) => STEPS[step].taskTypes;

// The one key this step can use: one of its own roles, with an item (a test, a group for fix, a step for refactor-step) exactly when the step takes one. The gate allows no other.
export function keyFitsStep(step, key) {
  const { role, item } = parseKey(key);
  return STEPS[step].roles.includes(role) && (item !== null) === namesItem(step);
}

// ---------- git ----------

const runGit = (root, args, options = {}) => spawnSync("git", args, { cwd: unitGitCwd(root), shell: false, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: OUTPUT_MAX_BUFFER, ...options });

// git's output in the unit's checkout, trimmed, or null where git says no.
export function gitOr(root, args) {
  const { status, stdout } = runGit(root, args, { stdio: ["ignore", "pipe", "ignore"] });
  return status === 0 ? stdout.trim() : null;
}

function git(root, ...args) {
  const { status, stdout, stderr, error } = runGit(root, args);
  if (status !== 0) throw new CheckpointRefused(`git ${args.join(" ")} failed: ${(stderr || error?.message || "").trim()}`);
  return stdout;
}

// --literal-pathspecs: a listed path is a file name, so `*` or `:/` in one cannot widen what is staged.
const literalGit = (root, command, ...args) => git(root, "--literal-pathspecs", command, ...args);

export function statusEntries(root, paths = []) {
  const output = literalGit(root, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", ...paths);
  return output.split("\0").filter(Boolean).map((entry) => ({ index: entry[0], worktree: entry[1], path: entry.slice(3) }));
}

const dirtyIn = (entries) => entries.filter(({ worktree }) => worktree !== " ").map(({ path }) => path);
const dirtyInWorktree = (root) => dirtyIn(statusEntries(root));

// Every path a commit has not taken, staged, changed, deleted or new. Ignored files are no one's leftovers, and the
// state directory is pb's own: a repo need not ignore it, and no checkpoint may stage it.
export const remainingFiles = (root) => statusEntries(root).map(({ path }) => path).filter((path) => !isStatePath(path));

// The untracked files, repo-relative, leaving out ignored files and pb's own state directory.
export const untrackedFiles = (root) => statusEntries(root).filter(({ index }) => index === "?").map(({ path }) => path).filter((path) => !isStatePath(path));

// The status is one git process: a caller that needs it twice with nothing written in between reads it once and passes it.
const stagedIn = (entries) => entries.filter(({ index }) => index !== " " && index !== "?").map(({ path }) => path);

const stage = (root, paths) => stagePaths((args) => git(root, ...args), paths);

// The branch checked out at the run root, or null for a detached HEAD.
export function branchOf(root) {
  const files = headFromFiles(unitGitCwd(root));
  if (files !== null) return files.branch;
  const { status, stdout } = runGit(root, ["symbolic-ref", "-q", "HEAD"]);
  return status === 0 ? stdout.trim().replace(/^refs\/heads\//, "") : null;
}

// The commit at the run root, or null in a repo with none yet.
export function headOf(root) {
  const files = headFromFiles(unitGitCwd(root));
  if (files !== null) return files.sha;
  const { status, stdout } = runGit(root, ["rev-parse", "-q", "--verify", "HEAD"]);
  return status === 0 ? stdout.trim() : null;
}

// The tree the working copy holds now, untracked files included and ignored ones and pb's state directory left out, as a
// checkpoint would commit it. It is built in a throwaway index, so the real index stays untouched. Null when git cannot say.
export function workingTreeOf(root) {
  const scratch = mkdtempSync(join(tmpdir(), "pb-tree-"));
  try {
    const env = { env: { ...process.env, GIT_INDEX_FILE: join(scratch, "index") } };
    const steps = [["read-tree", "HEAD"], ["add", "-A"], ["reset", "-q", "HEAD", "--", `:/${STATE_DIRECTORY}`], ["write-tree"]];
    let out = null;
    for (const args of steps) {
      const { status, stdout } = runGit(root, args, env);
      if (status !== 0) return null;
      out = stdout.trim();
    }
    return out;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// The tree a commit holds, or null where there is no such commit.
export function treeOfCommit(root, sha) {
  const { status, stdout } = runGit(root, ["rev-parse", "-q", "--verify", `${sha}^{tree}`]);
  return status === 0 ? stdout.trim() : null;
}

// A file's text at a commit, or null where the commit has no such file.
export function fileAtCommit(root, sha, path) {
  const { status, stdout } = runGit(root, ["show", `${sha}:${normalize(path)}`]);
  return status === 0 ? stdout : null;
}

export const diffOfCommit = (root, sha) => runGit(root, ["show", "--format=", sha]).stdout;
export const isOnHead = (root, sha) => runGit(root, ["merge-base", "--is-ancestor", sha, "HEAD"]).status === 0;

// ---------- the key ----------

// The three checks every key must pass to be the current one; a step's role rules come on top (assertCurrentKey).
export function assertKeyIsCurrent(key, { name, status, attempt }) {
  const { stage: keyStage, attempt: keyAttempt } = parseKey(key);
  if (status !== "active") throw new CheckpointRefused(`no stage is active, so ${key} cannot be committed`);
  if (keyStage !== name) throw new CheckpointRefused(`${key} is from stage ${keyStage}, and the active stage is ${name}`);
  if (keyAttempt !== attempt) throw new CheckpointRefused(`${key} is from attempt ${keyAttempt}, and stage ${name} is at attempt ${attempt}`);
}

export function assertCurrentKey(step, key, { stage }) {
  const { role } = parseKey(key);
  assertKeyIsCurrent(key, stage);
  if (!STEPS[step].roles.includes(role)) throw new CheckpointRefused(`${key} is from role ${role}, and step ${step} takes role ${rolesText(step)}`);
  if (namesItem(step) && parseKey(key).item === null) throw new CheckpointRefused(`${key} names no ${STEPS[step].item}, and step ${step} takes one`);
}

function parsedOrNull(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function readArtifact(artifactsDir, step, key) {
  const path = join(artifactsDir, `${key}.json`);
  const artifact = parsedOrNull(path);
  // A missing or broken return is the agent's own miss, for every step: the next try writes it.
  if (artifact === null) throw new CheckpointRefused(`step ${step} has no usable return: the artifact ${path} cannot be read, so nothing shows what it did and nothing was committed. Write the return with every field`);
  if (artifact.pb_key !== key) throw new CheckpointRefused(`the artifact ${path} has pb_key ${JSON.stringify(artifact?.pb_key)}, not ${key}`);
  if (!Array.isArray(artifact.files_changed)) throw new CheckpointRefused(`the artifact ${path} has no files_changed list`);
  return artifact;
}

// ---------- paths ----------

export const isOutside = (path) => path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path);

function assertNotRefusedDirectory(path, listed) {
  const segments = path.split(sep).map((segment) => segment.toLowerCase());
  const directory = REFUSED_DIRECTORIES.find((name) => segments.includes(name));
  if (directory !== undefined) throw new CheckpointRefused(`${listed} is inside ${directory}/, which a checkpoint never stages`);
}

// pb's own state directory at the repo's top, however the path spells it (`sub/../`, another letter case, the directory
// itself). An agent that lists one of its files (the build's test list pb shows it, say) listed what pb writes, not its
// own work: pb drops it with a note and goes on, since refusing it sent every retry into the same listing (live, a build
// run refused three times for .pairingbuddy/run/task/tests-now.json, then stopped). A state directory deeper down, or
// one reached through a link, is still refused by checkedPath.
export function isStatePath(listed) {
  if (typeof listed !== "string" || listed === "" || isAbsolute(listed)) return false;
  return normalize(listed).split(sep)[0].toLowerCase() === STATE_DIRECTORY;
}

// What a return listed of pb's state, as listed, so the checkpoint's word can name each.
export const statePathsListed = (filesChanged) => (Array.isArray(filesChanged) ? [...new Set(filesChanged.filter(isStatePath))] : []);
export const droppedNote = (dropped) => {
  const one = dropped.length === 1;
  return `pb dropped ${dropped.join(", ")} from files_changed: ${one ? "it is" : "they are"} pb's own state under ${STATE_DIRECTORY}/, which no step commits. Leave ${one ? "it" : "them"} out of files_changed`;
};

function linkTargetOrNull(path) {
  try {
    return readlinkSync(path);
  } catch {
    return null;
  }
}

// Where a path lands once every link is followed, for a path or a link target that does not exist yet too.
function landingPath(path) {
  try {
    return realpathSync(path);
  } catch (e) {
    if (e.code !== "ENOENT") throw new CheckpointRefused(`${path} cannot be resolved: ${e.code}`);
  }
  const link = linkTargetOrNull(path);
  return link === null ? join(landingPath(dirname(path)), basename(path)) : landingPath(resolve(dirname(path), link));
}

function isDirectory(path) {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function checkedPath(root, listed) {
  if (typeof listed !== "string" || listed === "") throw new CheckpointRefused(`a listed path must be a non-empty string: ${JSON.stringify(listed)}`);
  if (isAbsolute(listed)) throw new CheckpointRefused(`${listed} is an absolute path`);
  const path = normalize(listed);
  if (isOutside(path)) throw new CheckpointRefused(`${listed} is outside the repo`);
  assertNotRefusedDirectory(path, listed);
  const realRoot = realpathSync(root);
  const landing = relative(realRoot, landingPath(join(realRoot, path)));
  if (isOutside(landing)) throw new CheckpointRefused(`${listed} is a symlink that lands outside the repo`);
  assertNotRefusedDirectory(landing, listed);
  if (isDirectory(join(realRoot, path))) throw new CheckpointRefused(`${listed} is a directory, so it could sweep up what it holds. List its files.`);
  return path;
}

// ---------- the message ----------

// A fix group that touched tests alone is a test commit, and any other is a refactor.
const typeOfPaths = (paths) => (paths.every(isTestPath) ? "test" : "refactor");

function commitType(step, taskType, paths) {
  const { type, types } = STEPS[step];
  if (typesByPaths(step)) return typeOfPaths(paths);
  if (type !== undefined) return type;
  if (types !== undefined && Object.hasOwn(types, taskType ?? "")) return types[taskType];
  throw new CheckpointRefused(`step ${step} has no commit type for task type ${taskType}`);
}

// An issue key leading a subject, as in "ABC-12: …" or "ABC-12 …".
const ISSUE_KEY = LEADING_KEY;
const HISTORY_SUBJECTS = 20;

// The issue key of the branch HEAD is on (branch-key.mjs), or null on a detached HEAD or a branch with none.
function headBranchKey(root) {
  const { status, stdout } = runGit(root, ["symbolic-ref", "-q", "--short", "HEAD"]);
  return status === 0 ? branchIssueKey(stdout.trim()) : null;
}

// The repo's own subjects lead with an issue key when most of its recent ones do; else none is assumed.
function issueKeyLeads(root) {
  const { status, stdout } = runGit(root, ["log", `-${HISTORY_SUBJECTS}`, "--no-merges", "--format=%s"]);
  const subjects = status === 0 ? stdout.split("\n").filter(Boolean) : [];
  return subjects.length > 0 && subjects.filter((subject) => ISSUE_KEY.test(subject)).length * 2 > subjects.length;
}

// Every leading type prefix the model wrote, peeled, so the step's type never doubles; the rest stays as written.
function peelTypes(text) {
  let bare = text.trim();
  for (let peeled = bare.replace(TYPE_PREFIX, "").trim(); peeled !== bare; peeled = bare.replace(TYPE_PREFIX, "").trim()) bare = peeled;
  return bare;
}

// keyFirst: the repo leads its subjects with the issue key, so a subject that names one keeps it before the type.
// branchKey: the issue key of the branch the commit lands on, or null. It is a fact of the branch, so every subject carries
// it: it wins over a key the model wrote, and a subject that names none gets it (live: 15 of 17 commits lacked it).
function commitMessage(step, subject, taskType, paths, keyFirst = false, branchKey = null) {
  if (typeof subject !== "string" || BREAKS_LINE.test(subject)) throw new CheckpointRefused(`commit_subject must be a single line: ${JSON.stringify(subject)}`);
  const bare = peelTypes(subject);
  if (branchKey !== null && bare !== "") return commitMessage(step, `${branchKey}: ${bare.replace(ISSUE_KEY, "")}`, taskType, paths, keyFirst);
  if (bare === "") throw new CheckpointRefused(`the commit subject (commit_subject) is empty: write one line that says what this change does, got ${JSON.stringify(subject)}`);
  const type = commitType(step, taskType, paths);
  const key = keyFirst ? bare.match(ISSUE_KEY) : null;
  const rest = key === null ? "" : peelTypes(bare.slice(key[0].length));
  return key === null || rest === "" ? `${type}: ${bare}` : `${key[1]}: ${type}: ${rest}`;
}

// ---------- the plan ----------

function assertNothingElseStaged(whole, listed) {
  const stray = stagedIn(whole).filter((path) => !listed.includes(path));
  if (stray.length > 0) throw new CheckpointRefused(`changes outside the list are staged, so the commit would carry them: ${stray.join(", ")}`);
}

// The types a config step may re-route a task to: the ones that build with tests or tidy code.
export const RETYPES = ["new_feature", "bug_fix", "refactoring"];
export const isRetype = (type) => RETYPES.includes(type);

const isSaid = (text) => typeof text === "string" && text.trim() !== "";

// A refused edit leaves the tree as it was and the agent's return may not say so. Only an empty list that says why is a
// no-change anyone can trust, for every step alike: no_change_reason for nothing left to change, an ambiguity for a doubt
// (which the gate weighs like any other), or a config step's retype naming the task's real type. A silent no-change is
// refused, so the next try makes the change. A listed file that did not change is left out of the commit.
function assertChangeProven(step, { ambiguity, no_change_reason: noChangeReason, retype }, paths) {
  if (paths.length > 0 || isSaid(ambiguity) || isSaid(noChangeReason) || (step === "config" && isRetype(retype))) return;
  throw new CheckpointRefused(`step ${step} changed nothing and its return gives no no_change_reason or ambiguity to say why, so nothing was committed. Make the change, or say in no_change_reason why nothing is left to change, or in ambiguity what blocks it`);
}

const isInside = (path, directory) => !isOutside(relative(directory, path));

function assertInTestDirectory(listed, directories) {
  const strays = listed.filter((path) => !directories.some((directory) => isInside(path, directory)));
  if (strays.length > 0) throw new OutsideStepScope(`${strays.join(", ")} ${strays.length === 1 ? "is" : "are"} outside the test_directory ${directories.join(", ")}, and this step changes tests alone`, strays);
}

// What each step may touch, so a test cannot be written by the step that makes it pass, or left out of the commit
// that says it failed. scope is null for a step with no test, and holds the row's file for a step with one.
const SCOPE_CHECKS = {
  placeholders: (_root, listed, { testDirectories }) => assertInTestDirectory(listed, testDirectories),
  red(root, listed, { testDirectories, testFile }) {
    assertInTestDirectory(listed, testDirectories);
    if (!listed.includes(normalize(testFile)) && statusEntries(root, [testFile]).length > 0) throw new CheckpointRefused(`${testFile} changed and is not listed, so the commit would miss the test`);
  },
  green(root, listed, { testFile }) {
    if (listed.includes(normalize(testFile)) || statusEntries(root, [testFile]).length > 0) throw new OwnTestFileChanged(`${testFile} changed: GREEN changes the code and leaves the test as RED committed it`);
  },
  "refactor-step"(_root, listed, { testDirectories, role }) {
    if (role === "refactor-tests") assertInTestDirectory(listed, testDirectories);
  },
  "spike-unit"(_root, listed, { workingDirectory }) {
    if (typeof workingDirectory !== "string" || workingDirectory === "") throw new CheckpointRefused("the unit has no working_directory in spike.json, so its files have no place to be committed");
    const strays = listed.filter((path) => !isInside(path, workingDirectory));
    if (strays.length > 0) throw new OutsideStepScope(`${strays.join(", ")} ${strays.length === 1 ? "is" : "are"} outside the unit's working_directory ${workingDirectory}, and a spike unit changes files there alone`, strays);
  },
};

// The old names of the renames among paths: a step that renames a file often lists only the new name, and leaving the
// old one out would commit a copy and leave its deletion behind. Only an unstaged deletion of a tracked file that git
// pairs with a listed new file counts, so any other deletion stays someone's work in progress. git pairs them in a
// throwaway index, so the real index stays untouched.
// whole: the status of the whole tree. paths are file paths as that status names them, so its entries for them are the
// ones a status of those paths alone would give.
// Returns the pairs, [{ from, to }].
function renamedFrom(root, paths, whole) {
  const deleted = whole.filter(({ index, worktree }) => index === " " && worktree === "D").map(({ path }) => path);
  const added = whole.filter(({ path, index }) => paths.includes(path) && (index === "?" || index === "A")).map(({ path }) => path);
  if (deleted.length === 0 || added.length === 0) return [];
  const scratch = mkdtempSync(join(tmpdir(), "pb-renames-"));
  try {
    const index = join(scratch, "index");
    const realIndex = resolve(root, git(root, "rev-parse", "--git-path", "index").trim());
    if (existsSync(realIndex)) copyFileSync(realIndex, index);
    const env = { env: { ...process.env, GIT_INDEX_FILE: index } };
    const inScratch = (...args) => {
      const result = runGit(root, ["--literal-pathspecs", ...args], env);
      if (result.status !== 0) throw new CheckpointRefused(`git ${args[0]} failed while pairing renames: ${(result.stderr || "").trim()}`);
      return result.stdout;
    };
    // Not stagePaths: nothing here is committed, and every path is untracked or an unstaged deletion, which git add takes.
    inScratch("add", "--", ...added, ...deleted);
    const fields = inScratch("diff", "--cached", "-M", "--name-status", "-z", "HEAD", "--", ...added, ...deleted).split("\0");
    const pairs = [];
    for (let i = 0; i < fields.length; i += fields[i]?.startsWith("R") ? 3 : 2) {
      if (fields[i]?.startsWith("R") && added.includes(fields[i + 2]) && deleted.includes(fields[i + 1])) pairs.push({ from: fields[i + 1], to: fields[i + 2] });
    }
    return pairs;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// What to commit, or null for no change. Every check that needs no test run is here, so a refusal costs none.
// alreadyCommitted: this key has a commit, so a repeat of the step has nothing left to change.
export function planCommit(root, artifactsDir, step, key, { alreadyCommitted = false, taskType = null, scope = null } = {}) {
  const artifact = readArtifact(artifactsDir, step, key);
  const listed = [...new Set(artifact.files_changed.filter((path) => !isStatePath(path)).map((path) => checkedPath(root, path)))];
  const paths = listed.length === 0 ? [] : [...new Set(statusEntries(root, listed).map(({ path }) => path))];
  const swept = paths.find((path) => !listed.includes(path));
  if (swept !== undefined) throw new CheckpointRefused(`${swept} is not listed: a listed path matched it, so that path is a directory that is gone. List its files.`);
  SCOPE_CHECKS[step]?.(root, paths, scope);
  if (STEPS[step].provesChange && !alreadyCommitted) assertChangeProven(step, artifact, paths);
  if (paths.length === 0) return null;
  const message = commitMessage(step, artifact.commit_subject, taskType, paths, issueKeyLeads(root), headBranchKey(root));
  const whole = statusEntries(root);
  assertNothingElseStaged(whole, listed);
  const renames = renamedFrom(root, paths, whole);
  assertNoRenameLeftovers(root, step, renames, scope);
  return { paths: [...new Set([...paths, ...renames.map(({ from }) => from)])], message };
}

// The files a step can change, for the lines that still name a file it renamed: a step that may change any file is held
// to every line; GREEN never to its own test file, which only RED writes; a tests refactor only to the test directories.
// The other steps (placeholders, RED, a cut, a spike) are not judged.
const LEFTOVER_REACH = {
  mend: () => true,
  fix: () => true,
  docs: () => true,
  config: () => true,
  green: (path, scope) => typeof scope?.testFile !== "string" || path !== normalize(scope.testFile),
  "refactor-step": (path, scope) => scope?.role !== REFACTOR_TESTS_ROLE || (scope.testDirectories ?? []).some((directory) => isInside(path, directory)),
};

// A step that renames or renumbers a file takes every reference to its old path with it (rename-leftovers.mjs): a line
// it left naming the old path refuses the step, so its next try points each at the new one (live, 2026-12-25: a
// renumbered decision record's test still opened the old path and failed with ENOENT).
function assertNoRenameLeftovers(root, step, renames, scope) {
  const reach = LEFTOVER_REACH[step];
  if (reach === undefined || renames.length === 0) return;
  const left = renameLeftovers(root, renames, { mayChange: (path) => reach(path, scope) });
  if (left.length === 0) return;
  const count = left.reduce((n, { lines }) => n + lines.length, 0);
  throw new CheckpointRefused(`this step renames ${left.map(leftoverText).join("; ")}: ${count === 1 ? "that line still names" : "those lines still name"} the old path, so nothing was committed. Point each at the new path (a link, an import, a test that opens the file by path), list those files too, and return again`);
}

// ---------- the commit ----------

const failureText = ({ stderr, stdout, error }) => (stderr || stdout || error?.message || "").trim().slice(-REASON_CHARS);

const lastLine = (text) => text.trim().split("\n").at(-1);

// Test code ran in the repo after the plan was made, and `git commit` takes the whole index, so this looks again.
function assertNotMoved(root, { branch, head }) {
  const branchNow = branchOf(root);
  if (branchNow !== branch) throw new CheckpointStopped(`the branch moved from ${branch} to ${branchNow ?? "a detached HEAD"} while the tests ran, so nothing was committed`);
  const headNow = headOf(root);
  if (headNow !== head) throw new CheckpointStopped(`HEAD moved from ${head} to ${headNow} while the tests ran, so nothing was committed`);
}

function stageExactly(root, paths) {
  try {
    stage(root, paths);
  } catch (e) {
    if (e instanceof CheckpointRefused) throw new CheckpointStopped(`the listed paths changed while the tests ran, so nothing was committed: ${e.message}`);
    throw e;
  }
  const whole = statusEntries(root);
  const staged = stagedIn(whole);
  const differ = [...staged.filter((path) => !paths.includes(path)), ...paths.filter((path) => !staged.includes(path))];
  if (differ.length > 0) throw new CheckpointStopped(`the staged paths are not the listed ones, so nothing was committed: ${differ.join(", ")}`);
  return whole;
}

// LANGUAGE alone, so the words of git's own error stay English and a hook keeps the human's locale.
function tryCommit(root, message, timeout) {
  const result = runGit(root, ["commit", "-q", "-F", "-"], { input: message, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, LANGUAGE: "C" }, timeout });
  if (result.status !== 0 && lastLine(result.stderr ?? "") === WRITE_FAILED) throw new CheckpointStopped(`the commit could not be signed: ${failureText(result)}`);
  return result;
}

function checkedHookChanges(root, changed) {
  try {
    return changed.map((path) => checkedPath(root, path));
  } catch (e) {
    if (e instanceof CheckpointRefused) throw new CheckpointStopped(`the commit failed, and a hook changed a file no checkpoint may stage: ${e.message}`);
    throw e;
  }
}

// What the first try left in the worktree that was not there before it, which only a hook can have done. A file
// already dirty is someone's work in progress, so it stays out of the retry. A hook that changed nothing would fail alike.
function retryPaths(root, before, failed) {
  const changed = dirtyInWorktree(root).filter((path) => !before.includes(path));
  if (changed.length === 0) throw new CommitHookRefused(`the commit failed: ${failureText(failed)}`, failureText(failed));
  return checkedHookChanges(root, changed);
}

export function commitPaths(root, plan, timeout = COMMIT_TIMEOUT_MS) {
  const { paths, message } = plan;
  assertNotMoved(root, plan);
  const before = dirtyIn(stageExactly(root, paths));
  const first = tryCommit(root, message, timeout);
  const hookRetried = first.status !== 0;
  if (hookRetried) {
    stage(root, retryPaths(root, before, first));
    const second = tryCommit(root, message, timeout);
    if (second.status !== 0) throw new CommitHookRefused(`the commit failed after one retry: ${failureText(second)}`, failureText(second));
  }
  return { sha: git(root, "rev-parse", "HEAD").trim(), hookRetried };
}
