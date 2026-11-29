// The checks a project runs besides its tests: the typecheck, lint and format scripts of the packages pb's tests and
// sources belong to, and ruff or mypy for a Python project. pb never edits test-config.json with them: it names the
// ones lint_commands leaves out, and the human adds them. Node built-ins only.
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

const CHECK_SCRIPT = /^(type-?check|check-types|tsc|lint|lint:check|format:check|check)$/;
const FIXES_FILES = /--fix\b|--write\b/;

const read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

const jsonOf = (path) => {
  try {
    return JSON.parse(read(path));
  } catch {
    return null;
  }
};

const LOCKS = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"]];
const IN_FOLDER = { pnpm: "--dir", yarn: "--cwd", npm: "--prefix" };

// The root, and every folder on the way down to each runner's tests and to the sources.
function foldersOf(config) {
  const named = [config.source_directory, ...Object.values(config.runners ?? {}).map((runner) => runner.test_directory)];
  const folders = new Set(["."]);
  for (const path of named.filter((p) => typeof p === "string")) {
    for (let at = posix.normalize(path).replace(/\/$/, ""); at !== "." && !at.startsWith("..") && !at.startsWith("/"); at = posix.dirname(at)) folders.add(at);
  }
  return [...folders].sort();
}

function scriptChecks(config, root) {
  const manager = LOCKS.find(([lock]) => existsSync(join(root, lock)))?.[1] ?? "npm";
  return foldersOf(config).flatMap((folder) => Object.entries(jsonOf(join(root, folder, "package.json"))?.scripts ?? {})
    .filter(([name, script]) => CHECK_SCRIPT.test(name) && !FIXES_FILES.test(script))
    .map(([name]) => (folder === "." ? `${manager} run ${name}` : `${manager} ${IN_FOLDER[manager]} ${folder} run ${name}`)));
}

function pythonChecks(root) {
  const text = read(join(root, "pyproject.toml")) ?? "";
  const run = existsSync(join(root, "uv.lock")) ? "uv run " : "";
  return [...(/^\[tool\.ruff/m.test(text) ? [`${run}ruff check .`] : []), ...(/^\[tool\.mypy/m.test(text) ? [`${run}mypy .`] : [])];
}

// The project's checks that test-config.json's lint_commands does not run.
export function missingChecks(config, root) {
  const configured = new Set((config.lint_commands ?? []).map((command) => String(command).replace(/\s+/g, " ").trim()));
  return [...scriptChecks(config, root), ...pythonChecks(root)].filter((check) => !configured.has(check));
}
