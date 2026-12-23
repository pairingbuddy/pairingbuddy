// Scenario: config-globs. matchesGlob and outsideGlobs decide which files a config_change task may touch.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { matchesGlob, outsideGlobs } from "../../shared-node/glob-match.mjs";
import { coveringTestFile, isTestFileOf, runnerIdOfTestFile } from "../../shared-node/test-run.mjs";
import { suiteReach } from "../../shared-node/suite-shrink.mjs";

describe("a pattern without a slash", () => {
  test("matches the file name at the repo root", () => {
    assert.equal(matchesGlob("*.json", "package.json"), true);
  });

  test("matches the file name in a nested directory", () => {
    assert.equal(matchesGlob("*.json", "a/b/package.json"), true);
  });

  test("does not match a different file name", () => {
    assert.equal(matchesGlob("*.json", "a/b/package.js"), false);
  });
});

describe("a pattern with a slash", () => {
  test("matches the whole path", () => {
    assert.equal(matchesGlob("config/app.yaml", "config/app.yaml"), true);
  });

  test("does not match the same file name elsewhere", () => {
    assert.equal(matchesGlob("config/app.yaml", "src/config/app.yaml"), false);
  });

  test("ignores a leading slash", () => {
    assert.equal(matchesGlob("/config/app.yaml", "config/app.yaml"), true);
  });
});

describe("wildcards", () => {
  test("* matches within one directory", () => {
    assert.equal(matchesGlob("config/*.yaml", "config/app.yaml"), true);
  });

  test("* does not cross a directory", () => {
    assert.equal(matchesGlob("config/*.yaml", "config/sub/app.yaml"), false);
  });

  test("** crosses directories", () => {
    assert.equal(matchesGlob("config/**/app.yaml", "config/a/b/app.yaml"), true);
  });

  test("**/ also matches zero directories", () => {
    assert.equal(matchesGlob("config/**/app.yaml", "config/app.yaml"), true);
  });

  test("a lone ** matches every path", () => {
    assert.equal(matchesGlob("**", "any/deep/path/file.txt"), true);
  });

  test("? matches one character", () => {
    assert.equal(matchesGlob("file?.txt", "file1.txt"), true);
  });

  test("? does not match zero characters", () => {
    assert.equal(matchesGlob("file?.txt", "file.txt"), false);
  });

  test("? does not match two characters", () => {
    assert.equal(matchesGlob("file?.txt", "file12.txt"), false);
  });

  test("a dot in the pattern is literal", () => {
    assert.equal(matchesGlob("a.json", "aXjson"), false);
  });
});

describe("outsideGlobs", () => {
  test("returns the files no glob covers", () => {
    const outside = outsideGlobs(["*.json", "config/**"], ["package.json", "config/app.yaml", "src/index.js", "README.md"]);

    assert.deepEqual(outside, ["src/index.js", "README.md"]);
  });

  test("returns nothing when every file is covered", () => {
    assert.deepEqual(outsideGlobs(["**"], ["a.txt", "b/c.txt"]), []);
  });

  test("returns every file when there are no globs", () => {
    assert.deepEqual(outsideGlobs([], ["a.txt", "b.txt"]), ["a.txt", "b.txt"]);
  });
});

// Live, 2026-12-22: a runner's `*.test.{ts,tsx}` did not take a new `.ts` test, so the suite looked shrunk. Braces expand.
describe("braces", () => {
  test("each alternative matches", () => {
    assert.equal(matchesGlob("*.test.{ts,tsx}", "src/a.test.ts"), true);
    assert.equal(matchesGlob("*.test.{ts,tsx}", "src/a.test.tsx"), true);
    assert.equal(matchesGlob("src/{a,b/**}/*.ts", "src/b/c/d.ts"), true);
  });

  test("nothing else matches, and a lone brace is literal", () => {
    assert.equal(matchesGlob("*.test.{ts,tsx}", "src/a.test.js"), false);
    assert.equal(matchesGlob("a{b.txt", "a{b.txt"), true);
  });

  // The family: every place pb asks whether a file is a test file reads the runner's file_pattern through this one matcher.
  test("every test-file matcher takes a braced file_pattern", () => {
    const config = { runners: { web: { command: "vitest run", test_directory: "web", file_pattern: "*.test.{ts,tsx}", run_args: [] } } };
    assert.equal(runnerIdOfTestFile(config, "web/a.test.ts"), "web", "which runner runs a test");
    assert.equal(isTestFileOf(config)("web/a.test.ts"), true, "whether a file is a test file");
    assert.deepEqual(suiteReach(config, ["web/a.test.ts", "web/b.test.tsx"]), { reached: ["web/a.test.ts", "web/b.test.tsx"], unreached: [] }, "the suite's reach at its baseline");
  });
});

// Live, 2026-12-22: placeholders went into a helper file in a runner's folder that its pattern does not take, and the step
// asked where they go about 110 times. pb names the file itself: the sibling the covering runner's pattern takes.
describe("the test file a covering runner takes", () => {
  const config = { runners: {
    web: { command: "vitest run", test_directory: "web", file_pattern: "*.test.{ts,tsx}", run_args: [] },
    py: { command: "pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: [] },
    usual: { command: "jest", test_directory: "app", run_args: [] },
  } };

  test("a helper in a runner's folder gets the sibling name its pattern takes, keeping its extension", () => {
    assert.equal(coveringTestFile(config, "web/src/helpers.ts"), "web/src/helpers.test.ts");
    assert.equal(coveringTestFile(config, "web/src/view.tsx"), "web/src/view.test.tsx");
    assert.equal(coveringTestFile(config, "tests/support/fixtures.py"), "tests/support/test_fixtures.py");
    assert.equal(coveringTestFile(config, "app/lib/util.js"), "app/lib/util.test.js", "a runner with no pattern takes the usual names");
  });

  test("a file no runner's folder holds, or a test file of another kind, has none: pb works out a new runner for it", () => {
    assert.equal(coveringTestFile(config, "other/helpers.ts"), null);
    assert.equal(coveringTestFile(config, "tests/js/b.test.mjs"), null, "a node test in a pytest runner's folder");
    assert.equal(coveringTestFile(config, "web/src/helpers.js"), null, "no name of the pattern keeps its extension");
  });
});
