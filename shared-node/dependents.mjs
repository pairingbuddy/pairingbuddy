// Which test files a change to a shared test file can break, so a build step that changed one (a fixture, a helper, test
// setup) runs them before it commits: its own test passing says nothing of the tests that share what it changed. Pure:
// the caller hands the files and how to read them. Language-agnostic by name: a file depends on another when its text
// names that file's module (its file name without the extension, or a Python module's import name), directly or through
// another file that does.

import { posix } from "node:path";

// Files that set up how tests run rather than being imported by them: pb cannot trace what they reach, so the full suite runs.
const SETUP_FILE = /^(?:package\.json|pytest\.ini|pyproject\.toml|setup\.cfg|tox\.ini|tsconfig(?:\.[\w-]+)?\.json|\.mocharc(?:\.[\w]+)?|(?:vitest|jest|vite|babel|playwright|karma)\.config\.[cm]?[jt]s(?:on)?|\.babelrc(?:\.\w+)?|go\.mod)$/;

const isSetup = (path) => SETUP_FILE.test(posix.basename(path));

// pytest runs a conftest.py for every test under its folder, so the folder is what depends on it.
const isConftest = (path) => posix.basename(path) === "conftest.py";

const under = (dir, path) => dir === "." || dir === "" || path === dir || path.startsWith(`${dir.replace(/\/$/, "")}/`);

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The names a file is imported by: its stem, and for a Python file its dotted module path from any folder up.
function namesOf(path) {
  const ext = posix.extname(path);
  const stem = posix.basename(path, ext);
  const names = [stem];
  if (ext === ".py") {
    const parts = path.slice(0, -ext.length).split("/");
    for (let i = 0; i < parts.length - 1; i += 1) names.push(parts.slice(i).join("."));
  }
  return names;
}

// A name counts only as a whole word: "fixture" is not named by "fixture-extra".
const namePattern = (path) => new RegExp(`(?<![\\w-])(?:${namesOf(path).map(escaped).join("|")})(?![\\w-])`);

// changed: the shared paths. files: every file that could depend on them. Returns the test files to run, or full: true
// with why when one of the changes is setup pb cannot trace.
export function dependentTestFiles({ changed, files, readText, isTestFile }) {
  const setup = changed.find(isSetup);
  if (setup !== undefined) return { full: true, why: `${setup} sets up how the tests run, so pb cannot tell which tests it reaches`, files: [] };
  const reached = new Set(changed);
  for (const conftest of changed.filter(isConftest)) {
    const dir = posix.dirname(conftest);
    for (const file of files) if (under(dir, file)) reached.add(file);
  }
  let frontier = [...changed];
  while (frontier.length > 0) {
    const patterns = frontier.map(namePattern);
    frontier = files.filter((file) => !reached.has(file) && patterns.some((pattern) => pattern.test(readText(file))));
    for (const file of frontier) reached.add(file);
  }
  return { full: false, files: [...reached].filter(isTestFile).sort() };
}

// The production code a step changed: every path outside the test folders that is not test setup (which sharedChanges
// takes, as it runs the full suite).
export function codeChanges({ paths, testDirectories }) {
  return paths.filter((path) => !isSetup(path) && !testDirectories.some((dir) => under(dir, path)));
}

// What a step changed beyond its own files: every test-side path it does not own, and setup files anywhere.
export function sharedChanges({ paths, own, testDirectories }) {
  return paths.filter((path) => !own.includes(path) && (isSetup(path) || testDirectories.some((dir) => under(dir, path))));
}

// ---------- production code ----------

// Languages whose imports pb reads, so it follows a change to what really imports it rather than to every file that
// says its name: a module called "keys" is not used by every file that says "keys".
const JS_LIKE = /\.[cm]?[jt]sx?$/;
const traced = (path) => JS_LIKE.test(path) || path.endsWith(".py");
const JS_EXTENSIONS = ["", ".mjs", ".js", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".jsx", "/index.mjs", "/index.js", "/index.ts", "/index.tsx"];

// Every string literal that is a relative path ("./x", "../../cli/pb.mjs"): an import, a require, a new URL(…).
const RELATIVE_LITERAL = /["'`](\.\.?\/[^"'`\s$]*)["'`]/g;
// A file named with its extension, as a test that runs a script names it: join(ROOT, "cli", "pb.mjs").
const fileNamePattern = (path) => new RegExp(`(?<![\\w-])${escaped(posix.basename(path))}(?![\\w-])`);

const PY_FROM = /^\s*from\s+(\.*)([\w.]*)\s+import\s+\(?([\w\s,*]+)/gm;
const PY_IMPORT = /^\s*import\s+([\w.]+(?:\s*(?:as\s+\w+)?\s*,\s*[\w.]+)*)/gm;

// The dotted modules a Python file imports, relative ones made absolute from its own folder.
function pythonImports(file, text) {
  const dir = posix.dirname(file).split("/").filter((part) => part !== ".");
  const modules = [];
  for (const [, dots, module, names] of text.matchAll(PY_FROM)) {
    const base = dots.length === 0 ? module : [...dir.slice(0, dir.length - (dots.length - 1)), ...(module === "" ? [] : [module])].join(".");
    modules.push(base);
    for (const name of names.split(",").map((part) => part.trim().split(/\s+/)[0]).filter((name) => name !== "" && name !== "*")) modules.push(`${base}.${name}`);
  }
  for (const [, list] of text.matchAll(PY_IMPORT)) for (const part of list.split(",")) modules.push(part.trim().split(/\s+/)[0]);
  return modules.filter((module) => module !== "");
}

// The dotted names a Python file is imported by: its path from any folder up, a package by its folder.
function pythonNames(path) {
  const parts = path.slice(0, -".py".length).split("/");
  if (parts.at(-1) === "__init__") parts.pop();
  return parts.map((_, i) => parts.slice(i).join(".")).filter((name) => name !== "");
}

// A file's code without its comments, so a mention in a comment is no use: // and /* */ in a JS-like file, # in Python
// (and in shell). Strings are kept whole, so "https://x" or "#top" inside one cuts nothing. Other languages as they are.
const HASH_COMMENTS = /\.(?:py|sh|bash|zsh|rb|pl|ex|exs)$/;
export function withoutComments(file, text) {
  const js = JS_LIKE.test(file);
  const hash = HASH_COMMENTS.test(file);
  if (!js && !hash) return text;
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== ch && !(ch !== "`" && text[j] === "\n")) j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (js && ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (js && ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
    } else if (hash && ch === "#") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

// Whether file's text uses target: imports it, or names it to run.
function uses(file, text, target) {
  if (posix.extname(target) === ".py" && file.endsWith(".py")) {
    const names = new Set(pythonNames(target));
    if (pythonImports(file, text).some((module) => names.has(module))) return true;
  }
  for (const [, literal] of text.matchAll(RELATIVE_LITERAL)) {
    const base = posix.normalize(posix.join(posix.dirname(file), literal));
    if (JS_EXTENSIONS.some((ext) => `${base}${ext}` === target)) return true;
  }
  return fileNamePattern(target).test(text);
}

// changed: the paths a step changed, production code among them. files: every file of the repo. Returns the test files
// that import or run what changed, through other code and helpers; a test file reached is not followed further (a list
// of test files, as a suite's shard list, does not use them). Setup pb cannot trace runs the full suite; a file in a
// language whose imports pb does not read falls back to the files that name its module.
export function codeDependentTestFiles({ changed, files, readText, isTestFile }) {
  const setup = changed.find(isSetup);
  if (setup !== undefined) return { full: true, why: `${setup} sets up how the tests run, so pb cannot tell which tests it reaches`, files: [] };
  const reached = new Set(changed);
  const stripped = new Map();
  const code = (file) => {
    if (!stripped.has(file)) stripped.set(file, withoutComments(file, readText(file)));
    return stripped.get(file);
  };
  let frontier = changed.filter((path) => !isTestFile(path));
  while (frontier.length > 0) {
    const next = [];
    for (const file of files) {
      if (reached.has(file)) continue;
      const text = code(file);
      if (text === "") continue;
      const hit = frontier.some((target) => (traced(target) ? uses(file, text, target) : namePattern(target).test(text)));
      if (!hit) continue;
      reached.add(file);
      if (!isTestFile(file)) next.push(file);
    }
    frontier = next;
  }
  return { full: false, files: [...reached].filter(isTestFile).sort() };
}
