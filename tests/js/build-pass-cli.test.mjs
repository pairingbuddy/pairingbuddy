// pb's own build, Rework 3 in T11w (2026-12-14), against the built stages and the real pb CLI: a build sent back for a
// red suite in another file, with every test of the task finished. One wiring test per rule of shared-node/build-pass.mjs,
// whose cases are unit tests in build-pass.test.mjs.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { CLI, STAGE_SCRIPT, agents, git, gitEnv, removeTempDirs, row } from "./real-cli-repo.mjs";
import { GOOD, SAFETY_NET_SCRIPT, builtThenBroken, pb, stageArgs, startNamed } from "./built-then-broken.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";

after(removeTempDirs);

// The task's tests written with headers, as real test files declare them, so pb can tell each test's own lines.
const block = (id, body) => `test("${id}", () => {\n${body} ${id}\n});\n`;
const FINISHED = `${block("t0", "real")}${block("t1", "real")}`;
const STUBBED = `${block("t0", "placeholder")}${block("t1", "placeholder")}`;

async function sentBackWithEveryTestFinished() {
  const built = await builtThenBroken((r) => {
    r.write("tests/fixture.mjs", GOOD);
    return { commit_subject: "put the shared fixture back", files_changed: ["tests/fixture.mjs"] };
  });
  const { repo } = built;
  repo.write("tests/a.mjs", FINISHED);
  git(repo.dir, "commit", "-q", "-am", "test: name each test in its file");
  assert.deepEqual(startNamed(repo), { name: "code-safety-net", attempt: 1 });
  const net = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, built.act) });
  assert.equal(net.result.sentBack, "code-tdd", JSON.stringify(net.result));
  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });
  return built;
}

const pbRefusal = (repo, ...args) => {
  try {
    execFileSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    return `${error.stdout}${error.stderr}`;
  }
  assert.fail(`pb ${args.join(" ")} was not refused`);
};

test("real CLI: a pass sent back with every test finished carries its list over, asks no placeholders agent, and mends the failing test", async () => {
  const { repo, act, prompts } = await sentBackWithEveryTestFinished();
  assert.deepEqual(pb(repo, "tdd", "state").carry, ["t0", "t1"]);

  const roles = [];
  const rebuilt = await runScript(STAGE_SCRIPT, { ...stageArgs(2), agent: agents(repo, (role, key, prompt) => {
    roles.push(role);
    if (role === "create-test-placeholders") repo.write("tests/a.mjs", STUBBED);
    return act(role, key, prompt);
  }) });

  assert.equal(rebuilt.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.ok(!roles.includes("create-test-placeholders"), roles.join(", "));
  assert.ok(!roles.includes("verify-test-coverage"), `the first pass's coverage check found no gap and is carried: ${roles.join(", ")}`);
  assert.equal(readFileSync(join(repo.dir, "tests/a.mjs"), "utf8"), FINISHED, "the finished tests are as they were");
  assert.equal(prompts.length, 1, "one mend, for the failing test outside the task");
  assert.equal(repo.ledger().tests.full.passed, true);
});

// Live (2026-12-25): the safety net sent a build back for one missing test, and the re-run ran the whole coverage loop
// again, which planted the first pass's unbuilt cases once more and sent them through RED again. The coverage check runs
// once per task: a pass sent back carries the first pass's check, gaps and all, and builds only what it was handed.
test("real CLI: a pass sent back carries the first pass's coverage check even with gaps left, and asks no coverage agent", async () => {
  const { repo, act } = await sentBackWithEveryTestFinished();
  const dir = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  const [first] = readdirSync(dir).filter((name) => /^code-tdd\.verify-test-coverage\.-\.r\d+\.a1\.json$/.test(name)).sort().reverse();
  const check = JSON.parse(readFileSync(join(dir, first), "utf8"));
  writeFileSync(join(dir, first), JSON.stringify({ ...check, gaps: [{ scenario_id: "s1", test_case_id: "t9", description: "a case the first pass never built" }] }));

  const roles = [];
  const rebuilt = await runScript(STAGE_SCRIPT, { ...stageArgs(2), agent: agents(repo, (role, key, prompt) => {
    roles.push(role);
    return act(role, key, prompt);
  }) });

  assert.equal(rebuilt.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.ok(!roles.includes("verify-test-coverage"), `the first pass's check is carried: ${roles.join(", ")}`);
  assert.ok(!roles.includes("create-test-placeholders"), `nothing is planted again: ${roles.join(", ")}`);
});

test("real CLI: a placeholders step that stubs finished tests is refused, and they are put back as they were", async () => {
  const { repo } = await sentBackWithEveryTestFinished();
  const key = "code-tdd.create-test-placeholders.-.r1.a2";
  repo.write("tests/a.mjs", `${STUBBED}${block("t2", "placeholder")}`);
  repo.artifact(key, { commit_subject: "test: placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1"), row("t2")] });

  const said = pbRefusal(repo, "checkpoint", "--step", "placeholders", "--from", key);

  assert.match(said, /changed finished tests, so pb put them back as they were: t0, t1/);
  assert.equal(readFileSync(join(repo.dir, "tests/a.mjs"), "utf8"), `${FINISHED}${block("t2", "placeholder")}`, "the new placeholder stays beside them");
});

// A placeholder is told by its own lines too (shared-node/placeholder-test.mjs), whichever step wrote them last.
test("real CLI: a finished test whose lines are the placeholder body again goes back to its RED at the recheck, whoever wrote them", async () => {
  const { repo } = await sentBackWithEveryTestFinished();
  repo.write("tests/a.mjs", `test("t0", () => {\n  throw new Error("not implemented");\n});\n${block("t1", "real")}`);
  git(repo.dir, "commit", "-q", "-am", "fix: an unrelated step rewrote the file");

  const out = pb(repo, "tdd", "recheck");

  assert.deepEqual(out.reopened, []);
  assert.deepEqual(out.rebuild.map(({ id }) => id), ["t0"]);
});

test("real CLI: a finished test that is a placeholder again goes back to its RED at the recheck, not to its GREEN", async () => {
  const { repo } = await sentBackWithEveryTestFinished();
  repo.write("tests/a.mjs", `${block("t0", "placeholder")}${block("t1", "real")}`);
  git(repo.dir, "commit", "-q", "-am", "test: placeholders");
  const sha = git(repo.dir, "rev-parse", "HEAD");
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, commits: [...ledger.commits, sha], checkpoints: [...ledger.checkpoints, { step: "placeholders", key: "code-tdd.create-test-placeholders.-.r1.a2", committed: true, sha, stage: "code-tdd", attempt: 2 }] }));

  const out = pb(repo, "tdd", "recheck");

  assert.deepEqual(out.reopened, []);
  assert.deepEqual(out.rebuild.map(({ id }) => id), ["t0"]);
  const t0 = repo.ledger().tests.perTest.t0;
  assert.equal(t0.red, undefined, "its RED runs again");
  assert.equal(t0.green, undefined);
});
