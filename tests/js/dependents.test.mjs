import { test } from "node:test";
import assert from "node:assert/strict";

import { dependentTestFiles, sharedChanges } from "../../shared-node/dependents.mjs";

// The test files a change to a shared test file can break: those that use it, directly or through another helper.
const tree = (texts) => ({ files: Object.keys(texts), readText: (path) => texts[path] ?? "" });
const isTestFile = (path) => /\.test\.mjs$|(^|\/)test_[^/]*\.py$/.test(path);

test("a test file that imports a changed fixture depends on it", () => {
  const { files, readText } = tree({
    "tests/js/cli-repo-fixture.mjs": "export const x = 1;\n",
    "tests/js/publish.test.mjs": 'import { followUnitOpen } from "./cli-repo-fixture.mjs";\n',
    "tests/js/other.test.mjs": 'import { x } from "./harness.mjs";\n',
  });
  const found = dependentTestFiles({ changed: ["tests/js/cli-repo-fixture.mjs"], files, readText, isTestFile });
  assert.deepEqual(found, { full: false, files: ["tests/js/publish.test.mjs"] });
});

test("a helper that imports the fixture carries its dependents along", () => {
  const { files, readText } = tree({
    "tests/js/cli-repo-fixture.mjs": "",
    "tests/js/publish-run-fixture.mjs": 'export * from "./cli-repo-fixture.mjs";\n',
    "tests/js/publish-run.test.mjs": 'import "./publish-run-fixture.mjs";\n',
    "tests/js/unrelated.test.mjs": "",
  });
  const found = dependentTestFiles({ changed: ["tests/js/cli-repo-fixture.mjs"], files, readText, isTestFile });
  assert.deepEqual(found.files, ["tests/js/publish-run.test.mjs"]);
});

test("a changed test file runs itself", () => {
  const { files, readText } = tree({ "tests/js/tap.test.mjs": "" });
  assert.deepEqual(dependentTestFiles({ changed: ["tests/js/tap.test.mjs"], files, readText, isTestFile }).files, ["tests/js/tap.test.mjs"]);
});

test("a python module is found by its import name", () => {
  const { files, readText } = tree({
    "tests/helpers/repo_fixture.py": "",
    "tests/test_publish.py": "from tests.helpers.repo_fixture import make_repo\n",
    "tests/test_other.py": "import os\n",
  });
  assert.deepEqual(dependentTestFiles({ changed: ["tests/helpers/repo_fixture.py"], files, readText, isTestFile }).files, ["tests/test_publish.py"]);
});

test("a name that is only part of a longer name does not count", () => {
  const { files, readText } = tree({
    "tests/js/fixture.mjs": "",
    "tests/js/a.test.mjs": 'import "./fixture-extra.mjs";\n',
  });
  assert.deepEqual(dependentTestFiles({ changed: ["tests/js/fixture.mjs"], files, readText, isTestFile }).files, []);
});

test("a conftest.py runs every test file under its folder", () => {
  const { files, readText } = tree({
    "tests/unit/conftest.py": "",
    "tests/unit/test_a.py": "",
    "tests/unit/deep/test_b.py": "",
    "tests/other/test_c.py": "",
  });
  assert.deepEqual(dependentTestFiles({ changed: ["tests/unit/conftest.py"], files, readText, isTestFile }).files, ["tests/unit/deep/test_b.py", "tests/unit/test_a.py"]);
});

test("a test setup file pb cannot trace runs the full suite", () => {
  for (const setup of ["package.json", "pytest.ini", "pyproject.toml", "vitest.config.ts", "jest.config.js", "tests/setup.cfg", "tsconfig.json", ".mocharc.json"]) {
    const found = dependentTestFiles({ changed: [setup], files: [], readText: () => "", isTestFile });
    assert.equal(found.full, true, setup);
    assert.match(found.why, new RegExp(setup.replace(/[.]/g, "\\.")));
  }
});

// What a step changed beyond its own: test-side files that are not its own test files, and setup files anywhere.
test("shared changes are the test-side files a step does not own, and setup files", () => {
  const shared = sharedChanges({ paths: ["tests/js/a.test.mjs", "tests/js/cli-repo-fixture.mjs", "src/x.mjs", "package.json"], own: ["tests/js/a.test.mjs"], testDirectories: ["tests"] });
  assert.deepEqual(shared, ["tests/js/cli-repo-fixture.mjs", "package.json"]);
});

test("a step that changed only its own test file and code shares nothing", () => {
  assert.deepEqual(sharedChanges({ paths: ["tests/js/a.test.mjs", "src/x.mjs"], own: ["tests/js/a.test.mjs"], testDirectories: ["tests"] }), []);
});

test("a test directory of . counts every file but the step's own as test-side", () => {
  assert.deepEqual(sharedChanges({ paths: ["a.test.mjs", "helper.mjs"], own: ["a.test.mjs"], testDirectories: ["."] }), ["helper.mjs"]);
});

// A step that touched tests/js_suite.py reached ~30 test files: a comment that named it, and every test that names
// test_js_suite.py (a failure line it parses) through that test file, though none of them use the list (2026-12-08).
test("a name in a comment is no use, and a test file reached is not followed to the tests that name it", () => {
  const { files, readText } = tree({
    "tests/js_suite.py": "JS_TEST_FILES = []\n",
    "tests/test_js_suite.py": "from tests.js_suite import JS_TEST_FILES\n",
    "tests/js/mentions.test.mjs": "// tests/js_suite.py lists this file\ntest('x', () => {});\n",
    "tests/js/parses.test.mjs": 'const line = "FAILED tests/test_js_suite.py::test_js[gate]";\n',
  });
  const found = dependentTestFiles({ changed: ["tests/js_suite.py"], files, readText, isTestFile });
  assert.deepEqual(found, { full: false, files: ["tests/test_js_suite.py"] });
});
