// The safety net around `node --test`: a run that proves nothing, hangs or leaves a process behind fails, and the
// default run fails a test file that defines no tests or skips one outright.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { REPO_ROOT } from "./contracts/files.mjs";
import { LEFTOVER_TOKEN_ENV, environCarries, pidsCarrying, runNodeTests } from "./helpers/node-run.mjs";

const FIXTURES = "tests/fixtures/js_harness";
const run = (files, options = {}) => runNodeTests(files, { cwd: REPO_ROOT, ...options });
const output = (result) => `${result.stdout}\n${result.stderr}`;
const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const waitUntilGone = async (pid, ms = 3000) => {
  const deadline = Date.now() + ms;
  while (isAlive(pid) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 50));
  return !isAlive(pid);
};
const withTmp = async (body) => {
  const dir = mkdtempSync(join(tmpdir(), "node-run-"));
  try {
    return await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const killAll = (text) => {
  for (const pid of text.split(/\s+/).filter(Boolean)) {
    try {
      process.kill(Number(pid), 9);
    } catch {
      // already gone
    }
  }
};

test("a plain passing file passes", async () => {
  const result = await run([`${FIXTURES}/passes.fixture.mjs`]);

  assert.equal(result.status, 0, output(result));
});

test("a missing listed file fails and is named", async () => {
  const missing = "tests/js/does_not_exist.test.mjs";

  const result = await run(["tests/js/harness.test.mjs", missing]);

  assert.notEqual(result.status, 0);
  assert.ok(output(result).includes(missing), output(result));
});

test("a failing node test fails and is named", async () => {
  const result = await run([`${FIXTURES}/always_fails.fixture.mjs`]);

  assert.notEqual(result.status, 0);
  assert.ok(output(result).includes("fixture always fails deliberately"), output(result));
});

test("an empty file list fails without discovering tests", async () => {
  const result = await run([]);

  assert.notEqual(result.status, 0);
  assert.ok(!output(result).includes("always fails deliberately"), output(result));
});

for (const name of ["zero_tests", "all_skipped", "partly_skipped", "partly_todo"]) {
  test(`a listed file that proves nothing fails: ${name}`, async () => {
    const result = await run([`${FIXTURES}/${name}.fixture.mjs`]);

    assert.notEqual(result.status, 0, `${name} ran no real passing test and must not succeed:\n${output(result)}`);
    assert.match(result.stderr, /proved nothing/);
  });
}

test("a hanging file times out with its output and leaves no process", () =>
  withTmp(async (dir) => {
    const pidFile = join(dir, "pids.txt");
    const env = { ...process.env, HANG_PID_FILE: pidFile };
    let pids = [];
    try {
      const result = await run([`${FIXTURES}/hangs.fixture.mjs`], { timeoutMs: 3000, env });
      pids = readFileSync(pidFile, "utf8").split(/\s+/).filter(Boolean).map(Number);

      assert.notEqual(result.status, 0, output(result));
      assert.match(output(result), /timed out/i);
      assert.ok(output(result).includes("hang fixture started"), output(result));
      assert.equal(pids.length, 2, `fixture must record its own and its child's pid, got ${pids}`);
      assert.deepEqual(await Promise.all(pids.map((pid) => waitUntilGone(pid))), [true, true]);
    } finally {
      killAll(pids.join(" "));
    }
  }));

test("ps with the environment reads the pids that carry the token", () => {
  const text = [
    `  30 node -e setInterval(()=>{},1000) HOME=/x ${LEFTOVER_TOKEN_ENV}=tok-a TERM=x`,
    `  31 node child.js ${LEFTOVER_TOKEN_ENV}=tok-b`,
    `  32 grep X${LEFTOVER_TOKEN_ENV}=tok-a`,
    `  33 node ${LEFTOVER_TOKEN_ENV}=tok-ab`,
    "  34 /bin/sleep 5",
    "not a row",
  ].join("\n");

  // macOS prints the environment after the command: what comes before the token is shown.
  assert.deepEqual(pidsCarrying(text, "tok-a"), [{ pid: 30, command: "node -e setInterval(()=>{},1000) HOME=/x" }]);
});

test("a linux environ file carries the token only as its whole value", () => {
  const environ = Buffer.from(`HOME=/x\0${LEFTOVER_TOKEN_ENV}=tok-a\0TERM=x\0`);

  assert.equal(environCarries(environ, "tok-a"), true);
  assert.equal(environCarries(environ, "tok"), false);
  assert.equal(environCarries(Buffer.from("HOME=/x\0"), "tok-a"), false);
});

test("a file that leaves a process running fails and the process is stopped", () =>
  withTmp(async (dir) => {
    const pidFile = join(dir, "left.pid");
    const env = { ...process.env, LEFT_PID_FILE: pidFile };
    let pid = null;
    try {
      const result = await run([`${FIXTURES}/leaves_child.fixture.mjs`], { env });
      pid = Number(readFileSync(pidFile, "utf8"));

      assert.notEqual(result.status, 0, output(result));
      assert.ok(output(result).includes(`left 1 process running: ${pid} `), output(result));
      assert.equal(await waitUntilGone(pid, 1000), true, `process ${pid} the file left was not stopped`);
    } finally {
      if (pid !== null) killAll(String(pid));
    }
  }));

test("a file that leaves nothing running passes as before", async () => {
  const result = await run([`${FIXTURES}/passes.fixture.mjs`]);

  assert.equal(result.status, 0, output(result));
  assert.ok(!result.stderr.includes("left"), result.stderr);
});

test("a run with a file that defines no tests is told so, whatever the other files do", async () => {
  const result = await run([`${FIXTURES}/passes.fixture.mjs`, `${FIXTURES}/zero_tests.fixture.mjs`]);

  assert.notEqual(result.status, 0, output(result));
  assert.match(result.stderr, /ran no tests: tests\/fixtures\/js_harness\/zero_tests\.fixture\.mjs/);
});

// The default run (`node --test tests/`) has no runner around it, so the two cheapest proofs are checked here.
const DISCOVERED = (name) => name.endsWith(".test.mjs") || /^test-.*\.mjs$/.test(name);
const filesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? (entry.name === "node_modules" ? [] : filesUnder(join(dir, entry.name))) : [join(dir, entry.name)],
  );
const discoveredTestFiles = () =>
  filesUnder(join(REPO_ROOT, "tests"))
    .filter((file) => DISCOVERED(file.split("/").pop()))
    .map((file) => relative(REPO_ROOT, file));

test("every file the default run picks up registers a test", () => {
  const registers = /\b(test|it|describe)\s*\(/;
  const empty = discoveredTestFiles().filter((file) => !registers.test(readFileSync(join(REPO_ROOT, file), "utf8")));

  assert.deepEqual(empty, [], `files that would run no test: ${empty}`);
});

test("no file the default run picks up skips or marks a test todo outright", () => {
  const outright = /\b(test|it|describe)\.(skip|todo)\s*\(/;
  const quoted = new Set(["tests/js/skip-markers.test.mjs"]); // its sample lines name the markers, they do not use them
  const skipping = discoveredTestFiles().filter(
    (file) => !quoted.has(file) && !file.includes("/fixtures/") && outright.test(readFileSync(join(REPO_ROOT, file), "utf8")),
  );

  assert.deepEqual(skipping, [], `files that skip a test outright: ${skipping}`);
});
