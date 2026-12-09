// A suite wrapper is a test that runs other test files through the project's own test runner: tests/test_js_suite.py's
// shard tests run every node test file. pb's check of a step's dependents runs those files directly when they are
// dependents, so running the wrapper too reran the whole JS suite for any step that touched tests/js_suite.py (#146).
// suiteWrappers names a file's tests and which of them are wrappers, so pb runs only the others, by name.
import { test } from "node:test";
import assert from "node:assert/strict";

import { suiteWrappers } from "../../shared-node/dependents.mjs";

const reach = (file, texts, overrides = {}) => suiteWrappers({ file, files: Object.keys(texts), readText: (path) => texts[path] ?? "", overrides });

const HELPERS = [
  "import subprocess",
  "",
  'JS_TEST_FILES = ["tests/js/a.test.mjs", "tests/js/b.test.mjs"]',
  "",
  "def run_node_tests(files, cwd, timeout=300):",
  '    command = ["node", "--test", "--test-reporter=tap", *files]',
  "    proc = subprocess.Popen(command, cwd=cwd)",
  "    return proc",
  "",
  "def js_shards(files=None):",
  "    return [list(JS_TEST_FILES if files is None else files)]",
  "",
].join("\n");

const WRAPPER = [
  "from tests.js_suite import JS_TEST_FILES, js_shards, run_node_tests",
  "",
  'FIXTURES = "tests/fixtures/js_harness"',
  "",
  "def test_listed_js_files_exist():",
  "    assert JS_TEST_FILES",
  "",
  '@pytest.mark.parametrize("shard", range(4))',
  "def test_listed_js_files_pass(shard):",
  "    files = js_shards()[shard]",
  "    result = run_node_tests(files, cwd=REPO_ROOT)",
  "    assert result.returncode == 0",
  "",
  "def test_every_js_test_file_is_listed():",
  '    on_disk = sorted(p.as_posix() for p in (REPO_ROOT / "tests/js").glob("*.test.mjs"))',
  "    assert on_disk",
  "",
  "def test_passing_fixture_passes():",
  '    result = run_node_tests([f"{FIXTURES}/passes.test.mjs"], cwd=REPO_ROOT)',
  "    assert result.returncode == 0",
  "",
  "def test_fixture_outside_the_list(name):",
  '    listed_file = f"{FIXTURES}/{name}"',
  "    result = run_node_tests([listed_file], cwd=REPO_ROOT)",
  '    assert listed_file not in JS_TEST_FILES',
  "",
].join("\n");

test("a pytest test that runs the project's list of test files through a helper that spawns node --test is a wrapper", () => {
  const found = reach("tests/test_js_suite.py", { "tests/test_js_suite.py": WRAPPER, "tests/js_suite.py": HELPERS });

  assert.deepEqual(found, {
    tests: ["test_listed_js_files_exist", "test_listed_js_files_pass", "test_every_js_test_file_is_listed", "test_passing_fixture_passes", "test_fixture_outside_the_list"],
    wrappers: ["test_listed_js_files_pass"],
  });
});

test("a test that runs a fixture file it names, or one it only checks against the list, is no wrapper: it checks the runner", () => {
  const found = reach("tests/test_js_suite.py", { "tests/test_js_suite.py": WRAPPER, "tests/js_suite.py": HELPERS });

  assert.ok(!found.wrappers.includes("test_passing_fixture_passes"));
  assert.ok(!found.wrappers.includes("test_fixture_outside_the_list"));
});

test("a node test that spawns node --test over a computed list of files is a wrapper; one that spawns git is not", () => {
  const text = [
    'import { spawnSync } from "node:child_process";',
    'const LISTED = ["tests/js/a.test.mjs", "tests/js/b.test.mjs"];',
    'test("every listed file passes", () => {',
    '  const r = spawnSync(process.execPath, ["--test", ...LISTED]);',
    "  assert.equal(r.status, 0);",
    "});",
    'test("commits", () => {',
    '  spawnSync("git", ["commit", "-m", "x"]);',
    "});",
  ].join("\n");

  assert.deepEqual(reach("tests/js/all.test.mjs", { "tests/js/all.test.mjs": text }), { tests: ["every listed file passes", "commits"], wrappers: ["every listed file passes"] });
});

test("a file with no spawning test has no wrappers, and its tests are named", () => {
  const text = "def test_a():\n    assert 1\n\ndef test_b():\n    assert 2\n";

  assert.deepEqual(reach("tests/test_plain.py", { "tests/test_plain.py": text }), { tests: ["test_a", "test_b"], wrappers: [] });
});

test("tests nested in a class or a describe cannot be named one by one: tests is null, so the file runs whole", () => {
  const py = "class TestThing:\n    def test_a(self):\n        run_node_tests(FILES)\n";
  const js = 'describe("x", () => {\n  test("a", () => {});\n});\n';

  assert.equal(reach("tests/test_cls.py", { "tests/test_cls.py": py }).tests, null);
  assert.equal(reach("tests/js/d.test.mjs", { "tests/js/d.test.mjs": js }).tests, null);
});

test("the test-config override marks a test a wrapper, or never one", () => {
  const texts = { "tests/test_js_suite.py": WRAPPER, "tests/js_suite.py": HELPERS };
  const found = reach("tests/test_js_suite.py", texts, { "tests/test_js_suite.py::test_listed_js_files_exist": true, "tests/test_js_suite.py::test_listed_js_files_pass": false });

  assert.deepEqual(found.wrappers, ["test_listed_js_files_exist"]);
});

// pb's own build, Rework 1 in T11w (2026-12-08): the branch's wrapper also asserts that one file is in the list. That
// literal sat in the wrapper's body, so pb read it as a test that runs a fixture it names, ran the wrapper whole, and
// every RED that changed a JS test file was refused for the wrapper's failure. Only a test file fed to the runner makes
// a test a fixture check: one the test only checks against the list does not.
test("a wrapper that also asserts a test file is in the list is still a wrapper", () => {
  const branchWrapper = [
    "from tests.js_suite import JS_TEST_FILES, run_node_tests",
    "",
    "def test_listed_js_files_pass():",
    "    missing = [f for f in JS_TEST_FILES if not (REPO_ROOT / f).is_file()]",
    "",
    "    result = run_node_tests(JS_TEST_FILES, cwd=REPO_ROOT)",
    "",
    '    assert JS_TEST_FILES, "JS_TEST_FILES must not be empty"',
    '    assert "tests/js/harness.test.mjs" in JS_TEST_FILES, "harness test must be listed"',
    "    assert result.returncode == 0",
    "",
    "def test_passing_fixture_passes():",
    '    result = run_node_tests(["tests/fixtures/js_harness/passes.test.mjs"], cwd=REPO_ROOT)',
    "    assert result.returncode == 0",
    "",
  ].join("\n");

  const found = reach("tests/test_js_suite.py", { "tests/test_js_suite.py": branchWrapper, "tests/js_suite.py": HELPERS });

  assert.deepEqual(found.wrappers, ["test_listed_js_files_pass"]);
});
