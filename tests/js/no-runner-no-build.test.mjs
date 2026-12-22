// Scenario: pb never starts work it already knows will fail. A task whose tests sit where no runner of test-config.json
// takes them (a web folder while only one runner exists) could never run them, so its build would spend every agent only
// to fail. The test list is where pb first learns the task's test paths: a path no runner takes stops the build there,
// before any RED, files one runner proposal, and leaves the unit to park as any unit waiting on the human. The first task
// of a unit and a later one behave the same. Against the built code-tdd stage and the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { parkingFacts } from "../../shared-node/park-route.mjs";
import { readProposals } from "../../shared-node/unit-files.mjs";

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
  test(`${name} whose tests no runner takes starts no build: one runner proposal, and the unit parks with that reason`, async () => {
    const repo = makeRepo();
    given(repo);
    mkdirSync(join(repo.dir, "web", "src"), { recursive: true });
    repo.write(WEB_TEST, "placeholder\n");
    const { act, roles } = placeholdersInWeb(repo);

    await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });

    assert.deepEqual(roles.filter((role) => role !== "create-test-placeholders"), [], "no step past the test list ran");
    const proposals = readProposals(repo.dir);
    assert.equal(proposals.length, 1, JSON.stringify(proposals));
    assert.equal(proposals[0].key, "runners.web");
    assert.equal(proposals[0].new.test_directory, "web");
    assert.match(proposals[0].new.command, /vitest/);
    const facts = parkingFacts(repo.dir, repo.ledger());
    assert.equal(facts.active.waiting, true, "the unit waits on the human, so the parking rule parks it");
    assert.match(facts.active.why, new RegExp(WEB_TEST.replaceAll(".", "\\.")));
  });
}
