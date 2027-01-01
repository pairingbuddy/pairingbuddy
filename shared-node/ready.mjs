// A unit's checkout is ready when its tests can start: pb unit open runs the project's setup_commands there (install the
// packages, build what the tests import), then checks that each runner's program resolves. A fresh worktree has no
// installed packages, and a step run there comes back empty (live: a unit's first step found no test runner). With no
// setup_commands, a lock file whose packages are not installed is the one gap pb can name: it proposes the install. A lock
// file below the root (app/pnpm-lock.yaml) installs in its own folder, and a workspace there builds the packages its tests
// import (derivedSetup): live, a lock file in a subfolder was never seen, and stale dist/ folders failed every run.
// A test file no runner takes is the other gap pb can name before the work starts: it proposes the runner (runnerFor).
// Node built-ins only.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, delimiter, extname, join, posix, resolve } from "node:path";

import { projectEnv } from "./child-env.mjs";
import { composeProjectName, portClashWords, setupEnv } from "./compose-project.mjs";
import { DEFAULT_TIMEOUT_SECONDS, setupWords, tokenize } from "./test-run.mjs";

// The install a checkout with no setup_commands needs, by its lock file, and the folder that install fills.
const INSTALLS = [
  ["pnpm-lock.yaml", "pnpm install --frozen-lockfile", "node_modules"],
  ["yarn.lock", "yarn install --frozen-lockfile", "node_modules"],
  ["package-lock.json", "npm ci", "node_modules"],
  ["uv.lock", "uv sync --frozen", ".venv"],
];
const ERROR_CHARS = 1500;

function runnable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// A program word resolves as a path from the checkout, or on PATH.
const resolves = (word, root, env) => (word.includes("/") ? runnable(resolve(root, word)) : (env.PATH ?? "").split(delimiter).some((dir) => dir !== "" && runnable(join(dir, word))));

const tail = (text) => (text.length > ERROR_CHARS ? `…${text.slice(-ERROR_CHARS)}` : text);

// How deep below the root pb looks for a lock file: a workspace in a subfolder (app/, web/client/), never node_modules.
const LOCK_DEPTH = 2;
const SKIPPED = new Set(["node_modules", ".venv", "dist", "build", "target", "vendor"]);

// The folders, the root first, that hold a lock file pb knows, each with its first lock file: [{ dir, lock, folder }].
function lockDirs(root) {
  const found = [];
  const visit = (dir, depth) => {
    const hit = INSTALLS.find(([lock]) => existsSync(join(root, dir, lock)));
    if (hit) found.push({ dir, lock: hit[0], folder: hit[2] });
    if (depth === LOCK_DEPTH) return;
    let entries = [];
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    const folders = entries.filter((one) => one.isDirectory() && !one.name.startsWith(".") && !SKIPPED.has(one.name)).map((one) => one.name).sort();
    for (const name of folders) visit(dir === "." ? name : posix.join(dir, name), depth + 1);
  };
  visit(".", 0);
  return found;
}

// A package manager's words for a folder below the root, and the program that runs a script.
const IN_DIR = { "pnpm-lock.yaml": (dir) => `pnpm --dir ${dir}`, "yarn.lock": (dir) => `yarn --cwd ${dir}`, "package-lock.json": (dir) => `npm --prefix ${dir}` };
const RUNNER_OF = { "pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn", "package-lock.json": "npm" };

function installIn({ dir, lock }) {
  const install = INSTALLS.find(([name]) => name === lock)[1];
  if (dir === ".") return install;
  if (lock === "uv.lock") return `${install} --directory ${dir}`;
  return `${IN_DIR[lock](dir)} ${install.split(" ").slice(1).join(" ")}`;
}

function jsonAt(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

// The script that builds the packages a JS workspace's tests import: build:packages, else build at a workspace root.
function buildIn(root, { dir, lock }) {
  if (RUNNER_OF[lock] === undefined) return null;
  const manifest = jsonAt(join(root, dir, "package.json"));
  const scripts = manifest?.scripts ?? {};
  const workspace = existsSync(join(root, dir, "pnpm-workspace.yaml")) || manifest?.workspaces !== undefined;
  const script = typeof scripts["build:packages"] === "string" ? "build:packages" : workspace && typeof scripts.build === "string" ? "build" : null;
  if (script === null) return null;
  return dir === "." ? `${RUNNER_OF[lock]} run ${script}` : `${IN_DIR[lock](dir)} run ${script}`;
}

// The setup pb derives for a checkout with no setup_commands: each lock file's install in its own folder, then the build
// of the packages its tests import. [] when pb knows no lock file there.
export function derivedSetup(root) {
  return lockDirs(root).flatMap((found) => [installIn(found), buildIn(root, found)].filter((command) => command !== null));
}

// Runs the config's setup_commands in order, with no shell, under the worktree's own compose project and the config's
// setup_env (shared-node/compose-project.mjs). Null when each exited 0, else { error } with the exact error, which names
// a host port another stack holds first.
export function runSetup(root, config, env = projectEnv(process.env)) {
  const runEnv = setupEnv(root, config, env);
  for (const [program, ...args] of setupWords(config)) {
    const done = spawnSync(program, args, { cwd: root, env: runEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: DEFAULT_TIMEOUT_SECONDS * 1000, maxBuffer: 64 * 1024 * 1024 });
    if (done.error === undefined && done.status === 0) continue;
    const said = `${done.stderr ?? ""}${done.stdout ?? ""}`.trim() || (done.error?.code ?? `signal ${done.signal}`);
    const clash = portClashWords(said, runEnv);
    return { error: `the setup command ${[program, ...args].join(" ")} failed (exit ${done.status ?? done.error?.code ?? done.signal}): ${clash === null ? "" : `${clash}. `}${tail(said)}` };
  }
  return null;
}

// What pb starts, pb stops: the compose project pb named for a worktree goes down by name, no compose file needed, so what
// runs next finds the host ports as pb found them. Null when it went down or pb named none, else { error }.
export const stopOwnStack = (root, env = projectEnv(process.env)) => (composeProjectName(root) === null ? null : runSetup(root, { setup_commands: [`docker compose -p ${composeProjectName(root)} down`] }, env));
// With no full setup declared, pb's own stack is the compose file's, whole (pb never picks a subset), under its own name.
export const startOwnStack = (root, config, env = projectEnv(process.env)) => (composeProjectName(root) === null || !["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"].some((name) => existsSync(join(root, name))) ? null : runSetup(root, { setup_env: config.setup_env, setup_commands: ["docker compose up -d --wait"] }, env));

// Null when the checkout is ready, else { error } with the exact error, and { setup } when pb can propose the setup.
export function readyProblem(root, config, env = projectEnv(process.env)) {
  if (config.setup_commands === undefined) {
    const missing = lockDirs(root).find(({ dir, folder }) => !existsSync(join(root, dir, folder)));
    if (missing) {
      const at = (name) => (missing.dir === "." ? name : posix.join(missing.dir, name));
      return { error: `${at(missing.folder)} is missing, so the packages of ${at(missing.lock)} are not installed, and test-config.json names no setup_commands`, setup: derivedSetup(root) };
    }
  }
  const failed = runSetup(root, config, env);
  if (failed !== null) return failed;
  for (const [id, runner] of Object.entries(config.runners ?? {})) {
    const [program] = tokenize(runner.command);
    if (program !== undefined && !resolves(program, root, env)) return { error: `runner ${id} cannot start: ${program} is not found` };
  }
  return null;
}

const MANIFESTS = ["package.json", "pyproject.toml", "go.mod"];
const NAME_FILTER = ["{test_file}", "-t", "^{test_function}$"];

// How a test file of its kind runs: pytest for Python, the vitest or jest its package names, else node --test.
function commandFor(root, folder, file) {
  if (file.endsWith(".py")) return [existsSync(join(root, "uv.lock")) ? "uv run pytest" : "python3 -m pytest", ["{test_file}::{test_function}"]];
  if (!/\.[cm]?[jt]sx?$/.test(file)) return null;
  const text = existsSync(join(root, folder, "package.json")) ? readFileSync(join(root, folder, "package.json"), "utf8") : "";
  const prefix = folder === "." ? "npx" : `npx --prefix ${folder}`;
  if (text.includes('"vitest"')) return [`${prefix} vitest run`, NAME_FILTER];
  return text.includes('"jest"') ? [`${prefix} jest`, NAME_FILTER] : ["node --test", ["--test-name-pattern=^{test_function}$", "{test_file}"]];
}

// The runner pb proposes for a test file no runner takes, as { id, runner }, or null for a kind of file pb knows no runner
// of: its folder the nearest above the file with a package manifest, else the file's own folder, so it owns only what it
// was added for; its pattern the file's own name form (*.test.ts, test_*.py).
export function runnerFor(root, config, file) {
  const parents = [];
  for (let at = posix.dirname(file); at !== "." && at !== "/"; at = posix.dirname(at)) parents.push(at);
  const folder = parents.find((at) => MANIFESTS.some((name) => existsSync(join(root, at, name)))) ?? parents[0] ?? ".";
  const run = commandFor(root, folder, file);
  if (run === null) return null;
  const own = folder === "." ? "root" : folder.replaceAll("/", "-"); // its folder's whole path, so two src/ folders differ
  const id = Object.hasOwn(config.runners ?? {}, own) || folder === "." ? `${own}-tests` : own;
  return { id, runner: { name: id, command: run[0], test_directory: folder, file_pattern: basename(file).startsWith("test_") ? `test_*${extname(file)}` : basename(file).replace(/^[^._]+/, "*"), run_args: [], selector_template: run[1] } };
}
