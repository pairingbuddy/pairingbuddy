// cli/mod-test-one.mjs: `claude plugin test <dir>` has no name filter, so this runs the suite and speaks for one test.
// A fake `claude` first on PATH prints a canned suite output and exits with a canned code.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./pb-in-process.mjs";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HELPER = fileURLToPath(new URL("../../cli/mod-test-one.mjs", import.meta.url));

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const SUITE = [
  "mod/pane.test.tsx:",
  "(pass) the pane opens [12.5ms]",
  "(fail) the pane closes [3ms]",
  "(pass) a row per test: one [1ms]",
  "(pass) a row per test: two [1ms]",
  "",
  "mod/band.test.tsx:",
  "(pass) the pane closes [2ms]",
  "(fail) a row per test: three [1ms]",
  "",
  " 4 pass",
  " 2 fail",
].join("\n");

// A project dir with a fake claude that logs its argv and prints `output`, exiting `code`.
// cache: the fake also leaves node_modules/.vite behind, as claude plugin test does.
function project({ output = SUITE, code = 1, cache = false } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-mod-one-")));
  tempDirs.push(dir);
  const fake = join(dir, "claude");
  const leave = cache ? "mkdir -p node_modules/.vite/deps\ntouch node_modules/.vite/deps/x.js\n" : "";
  writeFileSync(fake, `#!/bin/sh\necho "$@" > ${JSON.stringify(join(dir, "argv.txt"))}\n${leave}cat <<'PB_EOF'\n${output}\nPB_EOF\nexit ${code}\n`);
  chmodSync(fake, 0o755);
  return dir;
}

function helper(dir, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [HELPER, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
  return { code: status, stdout, stderr };
}

describe("one mod test", () => {
  test("a named test that passes exits 0", () => {
    assert.equal(helper(project(), "mod/pane.test.tsx", "the pane opens").code, 0);
  });

  test("a named test that fails exits 1", () => {
    assert.equal(helper(project(), "mod/pane.test.tsx", "the pane closes").code, 1);
  });

  test("only the named file counts: the same name passing in another file speaks for that file alone", () => {
    assert.equal(helper(project(), "mod/band.test.tsx", "the pane closes").code, 0);
  });

  test("a parametrized test passes when every case passes, and fails when one fails", () => {
    const dir = project();

    assert.equal(helper(dir, "mod/pane.test.tsx", "a row per test").code, 0);
    assert.equal(helper(dir, "mod/band.test.tsx", "a row per test").code, 1);
  });

  test("a name the suite never printed exits 1 and says so", () => {
    const result = helper(project({ code: 0 }), "mod/pane.test.tsx", "no such test");

    assert.equal(result.code, 1);
    assert.match(result.stdout, /no test named "no such test" in mod\/pane\.test\.tsx/);
  });

  test("a name is matched whole, not as a prefix", () => {
    assert.equal(helper(project({ code: 0 }), "mod/pane.test.tsx", "the pane").code, 1);
  });

  test("with no arguments it is the whole suite, with the suite's exit code", () => {
    const dir = project({ code: 3 });

    const result = helper(dir);

    assert.equal(result.code, 3);
    assert.match(result.stdout, /4 pass/);
  });

  test("the Vite cache the suite leaves is removed, so the tree stays clean", () => {
    const dir = project({ cache: true });

    helper(dir, "mod/pane.test.tsx", "the pane opens");

    assert.equal(existsSync(join(dir, "node_modules")), false, "no node_modules is left behind");
  });

  test("a node_modules that was there before stays, and only a cache this run made goes", () => {
    const dir = project({ cache: true });
    mkdirSync(join(dir, "node_modules", "left-pad"), { recursive: true });

    helper(dir, "mod/pane.test.tsx", "the pane opens");

    assert.equal(existsSync(join(dir, "node_modules", "left-pad")), true);
    assert.equal(existsSync(join(dir, "node_modules", ".vite")), false);
  });

  // pb's check of the files a change reaches once handed it fifty files (2026-12-05): it read the second as a test name.
  // Words it does not take are a usage error (exit 2, no test failure), said before the suite runs.
  test("a second file where the name goes, or more than two words, is a usage error, not a failing test", () => {
    for (const args of [["mod/pane.test.tsx", "mod/band.test.tsx"], ["mod/pane.test.tsx", "the pane opens", "extra"]]) {
      const dir = project({ code: 0 });
      const result = helper(dir, ...args);
      assert.equal(result.code, 2, JSON.stringify(args));
      assert.match(result.stderr, /usage/);
      assert.equal(existsSync(join(dir, "argv.txt")), false, "the suite did not run");
    }
  });

  test("a file alone is the whole suite, with the suite's exit code", () => {
    const result = helper(project({ code: 0 }), "mod/pane.test.tsx");
    assert.equal(result.code, 0);
    assert.match(result.stdout, /4 pass/);
  });

  test("claude that cannot start is no failing test: exit 2", () => {
    const { status, stderr } = spawnSync(process.execPath, [HELPER, "mod/pane.test.tsx", "the pane opens"], { cwd: project(), encoding: "utf8", env: { ...process.env, PATH: "/nonexistent" } });
    assert.equal(status, 2);
    assert.match(stderr, /cannot run claude/);
  });
});
