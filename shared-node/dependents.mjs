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
  // A name only in a comment is no use of the file (tests that mention tests/js_suite.py in a comment do not run it).
  const code = new Map();
  const codeOf = (file) => {
    if (!code.has(file)) code.set(file, withoutComments(file, readText(file)));
    return code.get(file);
  };
  let frontier = [...changed];
  while (frontier.length > 0) {
    const patterns = frontier.map(namePattern);
    const next = files.filter((file) => !reached.has(file) && patterns.some((pattern) => pattern.test(codeOf(file))));
    for (const file of next) reached.add(file);
    // A test file reached is not followed further: another test naming it (a failure line it parses, a list of test files)
    // does not use what changed. Helpers and fixtures are followed.
    frontier = next.filter((file) => !isTestFile(file));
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

// The names after import: a parenthesised list may span lines; a bare one ends with its line, or it would run on into the
// next import and hide it.
const PY_FROM = /^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(?:\(([^)]*)\)|([\w \t,*]+))/gm;
const PY_IMPORT = /^[ \t]*import[ \t]+([\w.]+(?:[ \t]*(?:as[ \t]+\w+)?[ \t]*,[ \t]*[\w.]+)*)/gm;

// The dotted modules a Python file imports, relative ones made absolute from its own folder.
function pythonImports(file, text) {
  const dir = posix.dirname(file).split("/").filter((part) => part !== ".");
  const modules = [];
  for (const [, dots, module, listed, bare] of text.matchAll(PY_FROM)) {
    const names = listed ?? bare;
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

// ---------- tests that list a test folder's files ----------

// A call that lists the files of a folder. A test that makes one checks the folder's files themselves (each is in a suite
// list, each follows a rule), so a new file there is its business though nothing imports it: pb's own build left a new
// test file out of its suite list, and only the full suite's test_every_js_test_file_is_listed said so (2026-12-07).
const LISTING = /(?<![\w$])(?:readdirSync|readdir|opendirSync|opendir|globSync|glob|iglob|rglob|listdir|scandir|iterdir|walkSync|walk|Walk|WalkDir|Glob|ReadDir)\s*\(/;
const RECURSIVE = /\b(?:rglob|walkSync|walk|Walk|WalkDir)\s*\(|\*\*|recursive\s*[:=]\s*(?:true|True)/;
const LITERAL = /(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g;

// The folders a file's string literals name, as written: "tests/js", or the end of a joined path ".../tests/js".
const literalsOf = (text) => [...text.matchAll(LITERAL)].map(([, , body]) => body.replace(/\/+$/, ""));

// Whether a literal names dir, or (for a recursive listing) a folder above it.
function namesFolder(literals, dir, recursive) {
  const folders = recursive ? dir.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")) : [dir];
  return literals.some((literal) => folders.some((folder) => literal === folder || literal.endsWith(`/${folder}`)));
}

// The test that holds line i, by the nearest definition above it with less indent: a Python def, a JS test() or it(), a
// Go func Test. null when the line is at module level or in a helper, so the whole file runs.
const DEFINITIONS = [
  { pattern: /^(\s*)def\s+(\w+)\s*\(/, test: (name) => name.startsWith("test") },
  { pattern: /^(\s*)(?:test|it)\s*\(\s*(["'`])(.*?)\2/, name: 3, test: (name) => !name.includes("${") },
  { pattern: /^(\s*)func\s+(\w+)\s*\(/, test: (name) => /^Test/.test(name) },
];
const indentOf = (line) => /^\s*/.exec(line)[0].length;

function enclosingTest(lines, i) {
  const indent = indentOf(lines[i]);
  for (let j = i - 1; j >= 0; j -= 1) {
    for (const { pattern, name: group = 2, test } of DEFINITIONS) {
      const found = pattern.exec(lines[j]);
      if (found === null || found[1].length >= indent) continue;
      return test(found[group]) ? found[group] : null;
    }
    if (lines[j].trim() !== "" && indentOf(lines[j]) === 0) return null;
  }
  return null;
}

// added: the test files a step created (new in this task). files: every test-side file. Returns each other test file that
// lists the folder of an added file, with the tests in it that make the listing, or tests: null when a listing sits
// outside any test, so the whole file runs. A listing named only in a comment does not count.
export function enumeratingTests({ added, files, readText, isTestFile }) {
  if (added.length === 0) return [];
  const dirs = [...new Set(added.map((path) => posix.dirname(path)))];
  const out = [];
  for (const file of files) {
    if (added.includes(file) || !isTestFile(file)) continue;
    const code = withoutComments(file, readText(file));
    if (!LISTING.test(code)) continue;
    const lines = code.split("\n");
    // The folder must be named where the listing is made (its line, or the two above it, as a path built first), so a
    // test that lists a temp folder of its own and names the test folder elsewhere is not reached.
    const at = lines.flatMap((line, i) => (LISTING.test(line) ? [i] : []));
    // A name on the listing's line set elsewhere to a path (const MOD = ".../mod") counts as naming it there.
    const definedAt = (name) => lines.find((line) => new RegExp(`^\\s*(?:(?:export\\s+)?(?:const|let|var)\\s+)?${name}\\s*(?::[^=]*)?=(?!=)`).test(line)) ?? "";
    const near = (i) => {
      const window = lines.slice(Math.max(0, i - 2), i + 1).join("\n");
      const names = [...new Set(lines[i].match(/[A-Za-z_]\w*/g) ?? [])];
      return [window, ...names.map(definedAt)].join("\n");
    };
    const listsIt = (i) => dirs.some((dir) => namesFolder(literalsOf(near(i)), dir, RECURSIVE.test(lines[i])));
    const hits = at.filter(listsIt);
    if (hits.length === 0) continue;
    const names = hits.map((i) => enclosingTest(lines, i));
    out.push({ file, tests: names.includes(null) ? null : [...new Set(names)] });
  }
  return out;
}

// ---------- suite wrappers ----------

// A suite wrapper is a test that runs other test files through the project's own test runner, as tests/test_js_suite.py's
// shard tests run every node test file. pb's check of a step's dependents runs those files directly when they are
// dependents, so a wrapper only reruns them: a step that touched tests/js_suite.py reran the whole JS suite (#146).
const SPAWN = /(?<![\w$])(?:subprocess\.(?:run|Popen|call|check_call|check_output)|Popen|spawnSync|spawn|execFileSync|execFile|execSync|execa|os\.system)\s*\(/;
// A test runner on a command line: its program or its test flag, as a word of its own.
const RUNNER_WORD = /["'`](?:--test|pytest|jest|vitest|mocha|playwright|unittest)["'`]|["'`][^"'`\n]*(?:\bnode --test\b|\bpytest\b|\bgo test\b|\bbun test\b|\bnpm (?:run )?test\b|\bnpx (?:jest|vitest|mocha|playwright)\b|\bplugin test\b|\bmod-test-one\b)/;
// A literal that names a test file: a test that runs one it names checks the runner on a fixture, not the project's tests.
const TEST_FILE_LITERAL = /["'`][^"'`\n]*(?:\.(?:test|spec)\.[cm]?[jt]sx?|(?:^|\/)test_\w+\.py|_test\.(?:py|go))["'`]/;

// Each block of a file: a header line (a def, a function, a test call) and the lines under it, up to the next line at
// its indent or less that is not a closer.
function blocksOf(text, header) {
  const lines = text.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const found = header.exec(lines[i]);
    if (found === null) continue;
    const indent = indentOf(lines[i]);
    let j = i + 1;
    while (j < lines.length && (lines[j].trim() === "" || indentOf(lines[j]) > indent || /^\s*[)\]}]/.test(lines[j]))) j += 1;
    out.push({ name: found[found.length - 1], indent, body: lines.slice(i, j).join("\n") });
  }
  return out;
}

const FUNCTION_HEADER = /^\s*(?:async\s+)?(?:def|function)\s+(\w+)\s*\(|^\s*(?:export\s+)?(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/;
const spawnsRunner = (body) => SPAWN.test(body) && RUNNER_WORD.test(body);

// The functions of a text that spawn a test runner, by name.
function spawnersIn(text) {
  return blocksOf(text, FUNCTION_HEADER).map((block) => ({ ...block, name: FUNCTION_HEADER.exec(block.body.split("\n")[0]).slice(1).find(Boolean) })).filter(({ body }) => spawnsRunner(body)).map(({ name }) => name);
}

// The repo files a file imports: Python modules by name, JS-like relative paths.
function importedFiles(file, text, files) {
  if (file.endsWith(".py")) {
    const modules = new Set(pythonImports(file, text));
    return files.filter((other) => other.endsWith(".py") && pythonNames(other).some((name) => modules.has(name)));
  }
  const out = [];
  for (const [, literal] of text.matchAll(RELATIVE_LITERAL)) {
    const base = posix.normalize(posix.join(posix.dirname(file), literal));
    const hit = JS_EXTENSIONS.map((ext) => `${base}${ext}`).find((path) => files.includes(path));
    if (hit !== undefined) out.push(hit);
  }
  return out;
}

// The names that hold the project's list of test files: a top-level name set to a list of at least two test file paths,
// and the functions that build on one (a shard of it), followed until nothing new is found.
// A name used as itself: not a member of something else (obj.name), though a spread (...name) is a use.
const nameUsed = (name) => new RegExp(`(?<![\\w$])(?<![^.]\\.)${escaped(name)}(?![\\w$])`);
const TEST_FILE_LITERALS = new RegExp(TEST_FILE_LITERAL.source, "g");
const ASSIGNMENT = /^(?:export\s+)?(?:const\s+|let\s+|var\s+)?([A-Za-z_]\w*)\s*(?::[^=]*)?=(?!=)/;
function suiteListsIn(texts, testFilesIn) {
  const lists = new Set();
  const blocks = texts.flatMap((text) => [...blocksOf(text, ASSIGNMENT).filter(({ indent }) => indent === 0), ...blocksOf(text, FUNCTION_HEADER).map((block) => ({ ...block, name: FUNCTION_HEADER.exec(block.body.split("\n")[0]).slice(1).find(Boolean) }))]);
  for (const { name, body } of blocks) if (testFilesIn(body) >= 2) lists.add(name);
  for (let grew = true; grew; ) {
    grew = false;
    for (const { name, body } of blocks) {
      if (lists.has(name) || ![...lists].some((list) => nameUsed(list).test(body.split("\n").slice(1).join("\n")))) continue;
      lists.add(name);
      grew = true;
    }
  }
  return lists;
}

const TEST_HEADERS = {
  py: { header: /^(?:async\s+)?def\s+(test\w*)\s*\(/, nested: /^\s*class\s+Test\w*/m },
  js: { header: /^(?:test|it)\s*\(\s*(["'`])(.*?)\1/, nested: /^\s*describe(?:\.\w+)?\s*\(/m },
};

// file: a test file. files: every file of the repo pb may read. overrides: "<test_file>::<test_function>" to true (a
// wrapper) or false (never one), from test-config's wrapper_tests. Returns the file's top-level tests by name, or tests:
// null when they cannot be named one by one (in a class, a describe, a name built at run time), and which are wrappers.
export function suiteWrappers({ file, files, readText, overrides = {}, isTestFile = () => false }) {
  const text = withoutComments(file, readText(file));
  const kind = file.endsWith(".py") ? TEST_HEADERS.py : JS_LIKE.test(file) ? TEST_HEADERS.js : null;
  if (kind === null || kind.nested.test(text)) return { tests: null, wrappers: [] };
  const tests = blocksOf(text, kind.header).filter(({ indent }) => indent === 0);
  if (tests.some(({ name }) => name.includes("${"))) return { tests: null, wrappers: [] };
  const texts = [text, ...importedFiles(file, text, files).map((other) => withoutComments(other, readText(other)))];
  const spawners = new Set(texts.flatMap(spawnersIn));
  // A literal names a test file by the common shapes, or by the project's own runners' patterns.
  const namesTestFile = (body) => TEST_FILE_LITERAL.test(body) || literalsOf(body).some((literal) => isTestFile(literal));
  const lists = suiteListsIn(texts, (body) => (body.match(TEST_FILE_LITERALS) ?? []).length + literalsOf(body).filter((literal) => !TEST_FILE_LITERAL.test(`"${literal}"`) && isTestFile(literal)).length);
  const uses = (names, body) => [...names].some((name) => nameUsed(name).test(body));
  const calls = (body) => [...spawners].some((name) => new RegExp(`(?<![\\w$.])${escaped(name)}\\s*\\(`).test(body));
  // A wrapper runs the project's own tests: it spawns a runner (itself or through a helper) over the project's list of
  // test files (a name that holds or builds that list), or over a folder it lists, and names no test file of its own.
  // What a call passes the runner: the call's line, and the line that set a name it passes (one step back).
  const fed = (body) => {
    const lines = body.split("\n");
    const callLines = lines.filter((line) => (calls(line) || SPAWN.test(line)));
    const passed = callLines.flatMap((line) => line.match(/[A-Za-z_]\w*/g) ?? []);
    const setters = lines.filter((line) => passed.some((word) => new RegExp(`^\\s*(?:const\\s+|let\\s+)?${escaped(word)}\\s*=(?!=)`).test(line)));
    return [...callLines, ...setters].join("\n");
  };
  const wrapping = ({ name, body }) => {
    const said = overrides[`${file}::${name}`];
    if (typeof said === "boolean") return said;
    if (!(calls(body) || spawnsRunner(body))) return false;
    // A test file named in what the runner is fed makes it a check of the runner on a fixture; one the test only checks
    // against the list (an assert that a file is listed) does not (pb's own build, Rework 1 in T11w, 2026-12-08).
    const args = fed(body);
    if (namesTestFile(args)) return false;
    return uses(lists, args) || LISTING.test(args);
  };
  return { tests: tests.map(({ name }) => name), wrappers: tests.filter(wrapping).map(({ name }) => name) };
}
