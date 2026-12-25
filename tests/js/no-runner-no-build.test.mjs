// Scenario: pb never starts work it already knows will fail. A task whose tests sit where no runner of test-config.json
// takes them (a web folder while only one runner exists) could never run them, so its build would spend every agent only
// to fail. The test list is where pb first learns the task's test paths: for a path no runner takes, pb works out the
// runner from the file and its package manifest and applies it at once, before any RED, as it decides every question of a run. The first task
// of a unit and a later one behave the same. Against the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

after(removeTempDirs);

const WEB_TEST = "web/src/panel.test.ts";

// The test list puts t1 in the web folder; no runner of the repo's config takes it.
function placeholdersInWeb(repo) {
  const roles = [];
  const act = (role) => {
    roles.push(role);
    if (role === "create-test-placeholders") {
      repo.write("web/package.json", JSON.stringify({ devDependencies: { vitest: "1.0.0" } }));
      return { commit_subject: "list the tests", files_changed: [WEB_TEST], tests: [row("t0"), { ...row("t1"), test_file: WEB_TEST }] };
    }
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    return { commit_subject: `${role} ran`, files_changed: [] };
  };
  return { act, roles };
}

const unitFile = (repo) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));

const CASES = {
  "the unit's first task": () => {},
  "a later task of the same unit": (repo) => {
    const unit = unitFile(repo);
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ ...unit, tasks: [{ title: "Task 0", headSha: git(repo.dir, "rev-parse", "HEAD") }] }));
  },
};

for (const [name, given] of Object.entries(CASES)) {
  test(`${name} whose tests no runner takes gets the runner from pb at once, and the build goes on with no wait on the human`, async () => {
    const repo = makeRepo();
    given(repo);
    mkdirSync(join(repo.dir, "web", "src"), { recursive: true });
    repo.write(WEB_TEST, "placeholder\n");
    const { act, roles } = placeholdersInWeb(repo);

    await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

    const changes = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "proposals.json"), "utf8")).proposals;
    assert.equal(changes.length, 1, JSON.stringify(changes));
    assert.equal(changes[0].key, "runners.web");
    assert.equal(changes[0].status, "applied", "pb applied it: nobody is asked");
    assert.equal(changes[0].new.test_directory, "web");
    assert.match(changes[0].new.command, /vitest/);
    assert.equal(JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8")).runners.web.test_directory, "web");
    assert.notEqual(repo.ledger().stop?.code, "config-cannot-run", `no stop on the config: ${JSON.stringify(repo.ledger().stop)}`);
    assert.ok(roles.some((role) => role !== "create-test-placeholders"), `the build went past the test list: ${roles.join(", ")}`);
  });
}

// Live, 2026-12-22: placeholders went into a helper in a runner's folder that its pattern does not take, and the step asked
// where they go about 110 times. pb names the file the runner takes in its refusal, and adds no runner for a helper.
test("placeholders in a helper file a runner's folder holds are told the test file that runner takes", async () => {
  const web = { name: "web", command: "node fake.mjs", test_directory: "web", file_pattern: "*.test.{ts,tsx}", run_args: [], selector_template: ["{test_file}::{test_function}"] };
  const repo = makeRepo({ runners: { web } });
  mkdirSync(join(repo.dir, "web", "src"), { recursive: true });
  const prompts = [];
  const act = (role, _key, prompt) => {
    if (role === "create-test-placeholders") {
      prompts.push(prompt);
      const file = prompt.includes("web/src/helpers.test.ts") ? "web/src/helpers.test.ts" : "web/src/helpers.ts";
      repo.write(file, "placeholder t1\n");
      return { commit_subject: "list the tests", files_changed: [file], tests: [row("t0"), { ...row("t1"), runner_id: "web", test_file: file }] };
    }
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    return { commit_subject: `${role} ran`, files_changed: [] };
  };

  await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

  assert.ok(prompts.length >= 2, "the first list was refused");
  assert.match(prompts[1], /web\/src\/helpers\.test\.ts/, "the refusal names the file the web runner takes");
  assert.equal(JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8")).runners["web-tests"], undefined, "no runner is added for a helper");
});
