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

// What a step changed beyond its own files: every test-side path it does not own, and setup files anywhere.
export function sharedChanges({ paths, own, testDirectories }) {
  return paths.filter((path) => !own.includes(path) && (isSetup(path) || testDirectories.some((dir) => under(dir, path))));
}
