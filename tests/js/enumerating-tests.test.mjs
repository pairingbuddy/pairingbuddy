// A test that lists a test folder's files (that each is in a suite list, that each follows a rule) depends on every new
// file there, though nothing imports it. pb's own build, Task 115d2 (2026-12-07): the placeholders step made
// tests/js/reports-kept-tap.test.mjs and left it out of JS_TEST_FILES, and only the full suite's
// test_every_js_test_file_is_listed said so, at the very end, where the mend could not fix it.
import { test } from "node:test";
import assert from "node:assert/strict";

import { enumeratingTests } from "../../shared-node/dependents.mjs";

const isTestFile = (path) => /(?:^|\/)(?:test_[^/]+\.py|[^/]+\.test\.mjs|[^/]+_test\.go)$/.test(path);
const reach = (texts, added) => enumeratingTests({ added, files: Object.keys(texts), readText: (file) => texts[file] ?? "", isTestFile });

const SUITE_GUARD = [
  "from tests.js_suite import JS_TEST_FILES",
  "",
  "def test_listed_files_pass():",
  "    run(JS_TEST_FILES)",
  "",
  "def test_every_js_test_file_is_listed():",
  '    on_disk = sorted(p.as_posix() for p in (REPO_ROOT / "tests/js").glob("*.test.mjs"))',
  "    assert [f for f in on_disk if f not in JS_TEST_FILES] == []",
  "",
].join("\n");

test("a pytest test that globs the new file's folder is reached, by its own test function only", () => {
  const reached = reach({ "tests/test_js_suite.py": SUITE_GUARD, "tests/js/old.test.mjs": "test('x', () => {});" }, ["tests/js/new.test.mjs"]);

  assert.deepEqual(reached, [{ file: "tests/test_js_suite.py", tests: ["test_every_js_test_file_is_listed"] }]);
});

test("a node test that reads the folder with readdirSync is reached by the test that calls it", () => {
  const text = 'import { readdirSync } from "node:fs";\ntest("every mod test is registered", () => {\n  const files = readdirSync("mod").filter((f) => f.endsWith(".test.tsx"));\n});\n';

  assert.deepEqual(reach({ "tests/js/registry.test.mjs": text }, ["mod/new.test.tsx"]), [{ file: "tests/js/registry.test.mjs", tests: ["every mod test is registered"] }]);
});

test("a listing outside any test (module level or a helper) runs the whole file", () => {
  const text = 'import os\nFILES = os.listdir("tests/js")\n\ndef test_a():\n    assert FILES\n';

  assert.deepEqual(reach({ "tests/test_listing.py": text }, ["tests/js/new.test.mjs"]), [{ file: "tests/test_listing.py", tests: null }]);
});

test("a listing of another folder, or a file that names the folder without listing it, is not reached", () => {
  const texts = {
    "tests/test_other.py": 'def test_a():\n    files = list((ROOT / "docs").glob("*.md"))\n',
    "tests/test_names.py": 'def test_b():\n    assert "tests/js" in PATHS\n',
  };

  assert.deepEqual(reach(texts, ["tests/js/new.test.mjs"]), []);
});

test("a listing named only in a comment does not count", () => {
  const text = '# glob("tests/js") used to be here\ndef test_a():\n    assert True\n';

  assert.deepEqual(reach({ "tests/test_old.py": text }, ["tests/js/new.test.mjs"]), []);
});

test("the new file itself and non-test files are never its own guard; nothing added reaches nothing", () => {
  const text = 'test("lists", () => readdirSync("tests/js"));\n';

  assert.deepEqual(reach({ "tests/js/new.test.mjs": text, "tests/js/helper.mjs": text }, ["tests/js/new.test.mjs"]), []);
  assert.deepEqual(reach({ "tests/test_js_suite.py": SUITE_GUARD }, []), []);
});

test("a guard that lists the parent folder recursively reaches a file in a subfolder", () => {
  const text = 'def test_all_listed():\n    found = [p for p in Path("tests").rglob("test_*.py")]\n';

  assert.deepEqual(reach({ "tests/test_registry.py": text }, ["tests/unit/test_new.py"]), [{ file: "tests/test_registry.py", tests: ["test_all_listed"] }]);
});

test("a Go test that walks the folder is reached by its test function", () => {
  const text = 'func TestEveryCaseListed(t *testing.T) {\n\tfilepath.Walk("cases", func(p string, i os.FileInfo, e error) error { return nil })\n}\n';

  assert.deepEqual(reach({ "pkg/registry_test.go": text }, ["cases/new_test.go"]), [{ file: "pkg/registry_test.go", tests: ["TestEveryCaseListed"] }]);
});

test("a folder set in a constant above the test and listed through it is reached", () => {
  const text = 'const MOD = fileURLToPath(new URL("../../mod", import.meta.url));\n\ntest("every mod test takes the cap", () => {\n  for (const name of readdirSync(MOD).filter((f) => f.endsWith(".test.tsx"))) check(name);\n});\n';

  assert.deepEqual(reach({ "tests/js/mod-heavy.test.mjs": text }, ["mod/new.test.tsx"]), [{ file: "tests/js/mod-heavy.test.mjs", tests: ["every mod test takes the cap"] }]);
});
