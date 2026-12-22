// A unit's checkout is ready when its tests can start: pb unit open runs the project's setup_commands there (install the
// packages, build what the tests import), then checks that each runner's program resolves. A fresh worktree has no
// installed packages, and a step run there comes back empty (live: a unit's first step found no test runner). With no
// setup_commands, a lock file whose packages are not installed is the one gap pb can name: it proposes the install.
// A test file no runner takes is the other gap pb can name before the work starts: it proposes the runner (runnerFor).
// Node built-ins only.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { basename, delimiter, extname, join, posix, resolve } from "node:path";

import { projectEnv } from "./child-env.mjs";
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

// Null when the checkout is ready, else { error } with the exact error, and { install } when pb can propose the setup.
export function readyProblem(root, config, env = projectEnv(process.env)) {
  if (config.setup_commands === undefined) {
    const hit = INSTALLS.find(([lock]) => existsSync(join(root, lock)));
    if (hit && !existsSync(join(root, hit[2]))) return { error: `${hit[2]} is missing, so the packages of ${hit[0]} are not installed, and test-config.json names no setup_commands`, install: hit[1] };
  }
  for (const [program, ...args] of setupWords(config)) {
    const done = spawnSync(program, args, { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: DEFAULT_TIMEOUT_SECONDS * 1000, maxBuffer: 64 * 1024 * 1024 });
    if (done.error === undefined && done.status === 0) continue;
    const said = `${done.stderr ?? ""}${done.stdout ?? ""}`.trim() || (done.error?.code ?? `signal ${done.signal}`);
    return { error: `the setup command ${[program, ...args].join(" ")} failed (exit ${done.status ?? done.error?.code ?? done.signal}): ${tail(said)}` };
  }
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
// of: its folder the nearest above the file with a package manifest (else the file's top folder), its pattern the file's
// own name form (*.test.ts, test_*.py).
export function runnerFor(root, config, file) {
  const parents = [];
  for (let at = posix.dirname(file); at !== "." && at !== "/"; at = posix.dirname(at)) parents.push(at);
  const folder = parents.find((at) => MANIFESTS.some((name) => existsSync(join(root, at, name)))) ?? parents.at(-1) ?? ".";
  const run = commandFor(root, folder, file);
  if (run === null) return null;
  const name = basename(file);
  const id = folder === "." || Object.hasOwn(config.runners ?? {}, basename(folder)) ? `${folder === "." ? "root" : basename(folder)}-tests` : basename(folder);
  return { id, runner: { name: id, command: run[0], test_directory: folder, file_pattern: name.startsWith("test_") ? `test_*${extname(name)}` : name.replace(/^[^._]+/, "*"), run_args: [], selector_template: run[1] } };
}
