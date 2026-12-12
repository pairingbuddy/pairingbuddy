import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export class GitConfigRefused extends Error {}

export const DEFAULTS = {
  worktree_root: "worktrees",
  remote: "origin",
  protected_branches: ["main", "master"],
  branch_template: "{type}/{slug}",
  config_globs: [],
  commit: {
    red_commits: true,
    subject_template: "{type}: {subject}",
    require_signature: false,
    conventions: [],
  },
  pr: {
    title_template: "{type}: {summary}",
    base_branch: null,
    publish: "pr",
    stack_depth: 3,
    lint: {},
    conventions: [],
  },
};

// A relative worktree_root sits under the repo root; an absolute one stands as it is.
export const resolveWorktreeRoot = (worktreeRoot, repoRoot) => resolve(repoRoot, worktreeRoot);

// The worktree_root a config carries after reading: a path below the repo root stays relative and tidy, one outside it
// becomes absolute. A value that names the repo root itself (empty, ".") cannot hold worktrees, so it is refused.
function normaliseWorktreeRoot(worktreeRoot, root) {
  const absolute = resolveWorktreeRoot(worktreeRoot, root);
  if (absolute === resolve(root)) throw new GitConfigRefused(`git-config.json: field "worktree_root" must name a folder other than the repo root, got ${JSON.stringify(worktreeRoot)}`);
  return isInside(resolve(root), absolute) ? relative(resolve(root), absolute) : absolute;
}

function readNormalised(root, file, config) {
  const read = readConfigFile(file, config);
  read.worktree_root = normaliseWorktreeRoot(read.worktree_root, root);
  return read;
}

export const gitConfigPath = (root) => join(root, ".pairingbuddy", "git-config.json");

// The config as the file holds it over the defaults; a missing file is created with the defaults.
export function loadGitConfig(root) {
  const file = gitConfigPath(root);
  const config = structuredClone(DEFAULTS);
  if (!existsSync(file) && bootstrapExclusively(file, config)) return config;
  return readConfigFile(file, config);
}

// loadGitConfig for a run that keeps its units in worktrees: the first use adopts an existing worktrees folder and keeps it
// out of git, and the worktree_root read is normalised (a value naming the repo root is refused).
export function loadWorktreeGitConfig(root) {
  const file = gitConfigPath(root);
  const config = structuredClone(DEFAULTS);
  if (!existsSync(file)) {
    const written = bootstrap(root, file, config);
    if (written) return written;
  }
  return readNormalised(root, file, config);
}

// Writes the defaults, adopting an existing worktrees folder, and ignores the folder; null when another process won.
function bootstrap(root, file, config) {
  const written = { ...config, worktree_root: existingWorktreeFolder(root) ?? config.worktree_root };
  if (!bootstrapExclusively(file, written)) return null;
  ignoreWorktreeRoot(root, written.worktree_root);
  return written;
}

// The folder, relative to the repo root, that git already lists as holding a linked worktree; null when there is none.
function existingWorktreeFolder(root) {
  let listing;
  try {
    listing = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
  const top = realpathSync(root);
  // The first entry is the main worktree itself, never a linked one.
  const linked = listing.split("\n").filter((line) => line.startsWith("worktree ")).slice(1);
  for (const line of linked) {
    const folder = dirname(line.slice("worktree ".length));
    if (isInside(top, folder)) return relative(top, folder);
  }
  return null;
}

// True when path is strictly below top; false for top itself, a path outside it, or one on another drive.
function isInside(top, path) {
  const rel = relative(top, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// The bootstrap keeps the worktrees folder it just wrote into the config out of git, once, through the repo's own
// .git/info/exclude so no tracked file changes. A root that is not a git repo has nothing to exclude from.
function ignoreWorktreeRoot(root, worktreeRoot) {
  const excludeFile = excludeFilePath(root);
  if (!excludeFile) return;
  const entry = `${worktreeRoot}/`;
  const spellings = [entry, `/${entry}`, worktreeRoot, `/${worktreeRoot}`];
  const ignoreFile = join(root, ".gitignore");
  const tracked = existsSync(ignoreFile) ? readFileSync(ignoreFile, "utf8") : "";
  if (tracked.split("\n").some((line) => spellings.includes(line.trim()))) return;
  mkdirSync(dirname(excludeFile), { recursive: true });
  const current = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : "";
  if (current.split("\n").some((line) => spellings.includes(line.trim()))) return;
  const separator = current === "" || current.endsWith("\n") ? "" : "\n";
  writeFileSync(excludeFile, `${current}${separator}${entry}\n`);
}

// The exclude file shared by the repo and all its linked worktrees; null when root is not inside a git repo.
function excludeFilePath(root) {
  try {
    const path = execFileSync("git", ["rev-parse", "--git-path", "info/exclude"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return resolve(root, path);
  } catch {
    return null;
  }
}

// The same config, never created: for hooks and for the binding and lint paths, where a run hashed the file at open and
// a missing file means someone removed it, so defaults must not take the human's place.
export function readGitConfig(root) {
  const file = gitConfigPath(root);
  if (!existsSync(file)) throw new GitConfigRefused("git-config.json is missing, so it was removed after the run opened; restore it");
  return readConfigFile(file, structuredClone(DEFAULTS));
}

// readGitConfig with the worktree_root normalised, as loadWorktreeGitConfig reads it.
export function readWorktreeGitConfig(root) {
  const file = gitConfigPath(root);
  if (!existsSync(file)) throw new GitConfigRefused("git-config.json is missing, so it was removed after the run opened; restore it");
  return readNormalised(root, file, structuredClone(DEFAULTS));
}

function readConfigFile(file, config) {
  const parsed = parseConfigFile(file);
  validateTypes(parsed, DEFAULTS);
  return withLocalCleanupOn(mergeOverDefaults(config, parsed));
}

// cleanup has no default in the file: a config that does not say cleanup.local reads as on. A cleanup value that is not
// an object is the human's mistake: it is passed through as written, never replaced.
function withLocalCleanupOn(config) {
  if (config.cleanup === undefined) config.cleanup = {};
  if (isPlainObject(config.cleanup)) config.cleanup.local ??= true;
  return config;
}

// Writes defaults to a temp file, then hard-links it into place; never overwrites. False when another process won.
function bootstrapExclusively(file, config) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(temp, JSON.stringify(config, null, 2) + "\n");
  try {
    linkSync(temp, file);
    return true;
  } catch (err) {
    if (err.code === "EEXIST") return false;
    throw err;
  } finally {
    unlinkSync(temp);
  }
}

function parseConfigFile(file) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new GitConfigRefused(`git-config.json is not valid JSON: ${err.message}`);
  }
  if (!isPlainObject(parsed)) throw new GitConfigRefused("git-config.json must contain a JSON object");
  return parsed;
}

function kindOf(v) {
  return Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
}

// What a default allows: null defaults take null or a string; integer defaults take a non-negative integer (every integer
// default must be non-negative, so a future integer field inherits that rule); other defaults must match the default's kind.
function expectation(want) {
  if (want === null) return { accepts: (v) => v === null || typeof v === "string", describe: "a string or null" };
  if (Number.isInteger(want)) return { accepts: (v) => Number.isInteger(v) && v >= 0, describe: "a non-negative integer" };
  return { accepts: (v) => kindOf(v) === kindOf(want), describe: "of type " + kindOf(want) };
}

// Numbers show their value (-1, 1.5) because "got number" would not say what was wrong.
function describeGot(value) {
  return typeof value === "number" ? JSON.stringify(value) : kindOf(value);
}

// The file's own object checked as loading it would check it; throws a GitConfigRefused.
export const validateGitConfig = (parsed) => validateTypes(parsed, DEFAULTS);

// Checks each known field against expectation(); nested objects recurse.
function validateTypes(over, defaults, path = "") {
  for (const [key, value] of Object.entries(over)) {
    if (!Object.hasOwn(defaults, key)) continue;
    const want = defaults[key];
    const name = path + key;
    if (isPlainObject(want)) {
      if (!isPlainObject(value)) throw new GitConfigRefused(`git-config.json: field "${name}" must be an object`);
      if (Object.keys(want).length) validateTypes(value, want, name + ".");
      continue;
    }
    const expected = expectation(want);
    if (!expected.accepts(value)) throw new GitConfigRefused(`git-config.json: field "${name}" must be ${expected.describe}, got ${describeGot(value)}`);
  }
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function mergeOverDefaults(base, over) {
  for (const [key, value] of Object.entries(over)) {
    if (UNSAFE_KEYS.has(key)) continue;
    base[key] =
      isPlainObject(value) && isPlainObject(base[key]) ? mergeOverDefaults(base[key], value) : value;
  }
  return base;
}

// Pure rule: the configured protected branches plus the repo default branch known at run time.
export function protectedBranches(config, defaultBranch) {
  return new Set([...config.protected_branches, defaultBranch].filter(Boolean));
}

// Pure rule: case-insensitive membership of a branch in the protected set.
export function isBranchProtected(set, branch) {
  const wanted = branch.toLowerCase();
  return [...set].some((name) => name.toLowerCase() === wanted);
}

// The remote's HEAD as git knows it; null when unavailable (never guessed).
export function defaultBranchOf(root, remote) {
  try {
    const ref = execFileSync("git", ["symbolic-ref", "--quiet", `refs/remotes/${remote}/HEAD`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return ref.slice(`refs/remotes/${remote}/`.length) || null;
  } catch {
    return null;
  }
}

// Pure rule: the configured PR base branch, else the repo default branch, else unknown (null).
export function baseBranch(config, defaultBranch) {
  return config.pr.base_branch || defaultBranch || null;
}
