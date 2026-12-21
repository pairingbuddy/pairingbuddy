// A unit's checkout is ready when its tests can start: pb unit open runs the project's setup_commands there (install the
// packages, build what the tests import), then checks that each runner's program resolves. A fresh worktree has no
// installed packages, and a step run there comes back empty (live: a unit's first step found no test runner). With no
// setup_commands, a lock file whose packages are not installed is the one gap pb can name: it proposes the install.
// Node built-ins only.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";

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
