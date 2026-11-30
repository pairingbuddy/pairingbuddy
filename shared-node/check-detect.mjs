// The checks a project runs besides its tests: the typecheck, lint and format scripts of the packages pb's tests and
// sources belong to, and ruff or mypy for a Python project. pb never edits test-config.json with them: it names the
// ones lint_commands leaves out, and the human adds them. Node built-ins only.
import { existsSync, readFileSync, readdirSync } from "node:fs";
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

// The package manager of a folder: its own lock, else the repo root's, else npm.
const managerOf = (root, folder) => [folder, "."].map((at) => LOCKS.find(([lock]) => existsSync(join(root, at, lock)))?.[1]).find(Boolean) ?? "npm";

const checkScripts = (scripts) => Object.entries(scripts ?? {}).filter(([name, script]) => CHECK_SCRIPT.test(name) && !FIXES_FILES.test(script)).map(([name]) => name);

// A pnpm-workspace.yaml's package globs: its packages list, one "- glob" a line, comments and negations left out.
function pnpmGlobs(text) {
  const globs = [];
  let inPackages = false;
  for (const line of text.split("\n")) {
    if (/^\S/.test(line)) inPackages = /^packages:\s*$/.test(line);
    const item = inPackages ? line.match(/^\s+-\s+["']?([^"'#\s]+)["']?/) : null;
    if (item && !item[1].startsWith("!")) globs.push(item[1]);
  }
  return globs;
}

// A glob's folders, relative to the repo root: a plain path, or one whose last part is * (each folder in it).
function membersOf(root, folder, globs) {
  return globs.flatMap((glob) => {
    const path = posix.normalize(posix.join(folder, glob.replace(/\/$/, "")));
    if (!path.endsWith("/*")) return [path];
    const parent = path.slice(0, -2);
    try {
      return readdirSync(join(root, parent), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => posix.join(parent, entry.name)).sort();
    } catch {
      return [];
    }
  }).filter((member) => existsSync(join(root, member, "package.json")));
}

// package.json's workspaces: a list of globs, or { packages: [...] }.
const packageGlobs = (manifest) => {
  const globs = Array.isArray(manifest?.workspaces) ? manifest.workspaces : manifest?.workspaces?.packages;
  return Array.isArray(globs) ? globs.filter((glob) => typeof glob === "string" && !glob.startsWith("!")) : null;
};

// The workspace a folder roots, or null: its member folders and package manager.
function workspaceAt(root, folder) {
  const yaml = read(join(root, folder, "pnpm-workspace.yaml"));
  if (yaml !== null) return { folder, manager: "pnpm", members: membersOf(root, folder, pnpmGlobs(yaml)) };
  const globs = packageGlobs(jsonOf(join(root, folder, "package.json")));
  return globs === null ? null : { folder, manager: managerOf(root, folder), members: membersOf(root, folder, globs) };
}

// A run of one script in every member that has it. yarn has no form every version takes, so it runs member by member.
const RECURSIVE = {
  pnpm: (folder, name) => [`pnpm${folder === "." ? "" : ` --dir ${folder}`} -r --if-present run ${name}`],
  npm: (folder, name) => [`npm${folder === "." ? "" : ` --prefix ${folder}`} run ${name} --workspaces --if-present`],
  yarn: (folder, name, members) => members.map((member) => runIn("yarn", member, name)),
};

const runIn = (manager, folder, name) => (folder === "." ? `${manager} run ${name}` : `${manager} ${IN_FOLDER[manager]} ${folder} run ${name}`);

// One check per script name across a workspace: the root's own script when it has one, which the project wrote to cover
// the workspace, else the members' scripts run recursively. Each names the members whose script it runs and the members
// with no such script; a root script's reach is the project's own, so it names none.
function workspaceChecks(root, workspace) {
  const own = checkScripts(jsonOf(join(root, workspace.folder, "package.json"))?.scripts);
  const members = [...workspace.members].sort();
  const scripts = Object.fromEntries(members.map((member) => [member, checkScripts(jsonOf(join(root, member, "package.json"))?.scripts)]));
  const names = [...new Set([...own, ...Object.values(scripts).flat()])].sort();
  return names.flatMap((name) => {
    if (own.includes(name)) return [{ check: runIn(workspace.manager, workspace.folder, name) }];
    const covers = members.filter((member) => scripts[member].includes(name));
    const none = members.filter((member) => !covers.includes(member));
    return RECURSIVE[workspace.manager](workspace.folder, name, covers).map((check) => ({ check, covers, none }));
  });
}

// Every check the project's scripts give, each { check } or, in a workspace, { check, covers, none }.
function scriptChecks(config, root) {
  const folders = foldersOf(config);
  const workspaces = folders.map((folder) => workspaceAt(root, folder)).filter(Boolean);
  const inWorkspace = (folder) => workspaces.some(({ folder: at, members }) => at === folder || members.includes(folder));
  const own = folders.filter((folder) => !inWorkspace(folder)).flatMap((folder) => checkScripts(jsonOf(join(root, folder, "package.json"))?.scripts).map((name) => ({ check: runIn(managerOf(root, folder), folder, name) })));
  return [...own, ...workspaces.flatMap((workspace) => workspaceChecks(root, workspace))];
}

function pythonChecks(root) {
  const text = read(join(root, "pyproject.toml")) ?? "";
  const run = existsSync(join(root, "uv.lock")) ? "uv run " : "";
  return [...(/^\[tool\.ruff/m.test(text) ? [`${run}ruff check .`] : []), ...(/^\[tool\.mypy/m.test(text) ? [`${run}mypy .`] : [])];
}

// uv run's own flags: they pick what is installed, not what the tool checks. Those that take a value take the next word.
const UV_VALUE_FLAGS = new Set(["--extra", "--group", "--with", "--python", "-p", "--package", "--env-file"]);
const UV_BARE_FLAG = /^--(all-extras|all-groups|dev|no-dev|frozen|locked|no-sync|isolated|offline|no-project|active|quiet|verbose)$|^-[qv]+$/;

function dropUvFlags(words) {
  const rest = [];
  for (let at = 0; at < words.length; at += 1) {
    if (UV_VALUE_FLAGS.has(words[at])) at += 1;
    else if (/^--[a-z-]+=/.test(words[at]) && UV_VALUE_FLAGS.has(words[at].split("=")[0])) continue;
    else if (!UV_BARE_FLAG.test(words[at])) return [...rest, ...words.slice(at)];
  }
  return rest;
}

// A package manager's script run: the folder it runs in, whether it runs across the workspace, and the script with its
// arguments. Flag spelling and order, "run" itself, and --if-present (which only skips members without the script) are
// left out.
const FOLDER_FLAGS = { pnpm: ["--dir", "-C"], npm: ["--prefix"], yarn: ["--cwd"] };
const ACROSS_FLAGS = { pnpm: ["-r", "--recursive"], npm: ["--workspaces", "-ws"], yarn: [] };

function scriptRunKey(manager, words) {
  let folder = ".";
  let across = false;
  const rest = [];
  for (let at = 0; at < words.length; at += 1) {
    const [flag, value] = words[at].split(/=(.*)/s);
    if (FOLDER_FLAGS[manager].includes(flag)) folder = posix.normalize(value ?? words[(at += 1)] ?? ".").replace(/\/$/, "");
    else if (ACROSS_FLAGS[manager].includes(words[at])) across = true;
    else if (words[at] !== "--if-present") rest.push(words[at]);
  }
  if (rest[0] === "run" || rest[0] === "run-script") rest.shift();
  return [manager, `@${folder}`, ...(across ? ["across"] : []), "run", ...rest].join(" ");
}

// What a command checks: its words with the runner's own flags left out, so two commands that run the same tool with the
// same arguments compare equal.
export function checkKey(command) {
  const words = String(command).trim().split(/\s+/);
  if (words[0] === "uv" && words[1] === "run") return ["uv", "run", ...dropUvFlags(words.slice(2))].join(" ");
  if (words[0] in FOLDER_FLAGS) return scriptRunKey(words[0], words.slice(1));
  return words.join(" ");
}

// The project's checks that test-config.json's lint_commands does not run.
export function missingChecks(config, root) {
  const configured = new Set((config.lint_commands ?? []).map(checkKey));
  return [...scriptChecks(config, root).map(({ check }) => check), ...pythonChecks(root)].filter((check) => !configured.has(checkKey(check)));
}

// What each workspace check reaches: the members it runs in (covers) and those with no such script (none).
export const checkCoverage = (config, root) => scriptChecks(config, root).filter(({ covers }) => covers !== undefined);
