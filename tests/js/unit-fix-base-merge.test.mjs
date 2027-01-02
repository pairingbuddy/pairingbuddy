// A fix unit that already took its base in by a merge pb made (its conflicts resolved by a Mend task), with that merge
// never recorded in baseMerges, whose base then moves again with a conflict: pb merges the new base in, keeps every
// recorded commit as it is, records both merges, and hands out the task that resolves the markers instead of publish.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { env, makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { installGhShim, viewEnv } from "./gh-shim-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const write = (repo, file, content, message) => {
  writeFileSync(join(repo.dir, file), content);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", message);
  return git(repo, "rev-parse", "HEAD");
};
const onMain = (repo, content) => {
  git(repo, "switch", "-q", "main");
  const sha = write(repo, "shared.txt", content, `main writes ${content.trim()}`);
  git(repo, "push", "-q", "origin", "main");
  git(repo, "switch", "-q", "feat/x");
  return sha;
};
const outputOf = (result) => result.stderr + result.stdout;
// A chore needs no runner that selects one test, which the fixture's runner cannot: its code run then opens.
const openableAsChore = (unitFile) => writeFileSync(unitFile, JSON.stringify({ ...JSON.parse(readFileSync(unitFile, "utf8")), type: "chore" }));

// recordedBase "pr-head" keeps the PR head as baseSha; "merge" names the earlier base merge itself, as an older pb wrote it.
// publishRun opens the unit's publish run before the base moves again, as the Stop hook does once the unit's task ended.
function unitWithUnrecordedBaseMerge({ recordedBase, publishRun = false }) {
  const repo = makeRepo({ openTask: false, remote: true });
  git(repo, "switch", "-q", "main");
  write(repo, "shared.txt", "base\n", "add shared.txt");
  git(repo, "push", "-q", "origin", "main");
  git(repo, "switch", "-q", "-c", "feat/x");
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  git(repo, "add", "fake.mjs");
  const prHead = write(repo, "shared.txt", "pr\n", "the PR writes shared.txt");
  git(repo, "push", "-q", "-u", "origin", "feat/x");
  const gh = installGhShim();
  const run = (...args) => pbWithEnv(repo, gh.env(viewEnv({ head: "feat/x", base: "main", state: "OPEN", headRefOid: prHead })), ...args);
  assert.equal(run("unit", "fix").code, 0);
  const unitFile = join(repo.dir, ".pairingbuddy", "run", "unit.json");

  // The earlier base merge: pb merged the moved base with its conflict marked, and a Mend task resolved it.
  onMain(repo, "main one\n");
  const first = run("unit", "status");
  assert.equal(first.code, 0, outputOf(first));
  const earlierMerge = git(repo, "rev-parse", "HEAD");
  const placeholder = write(repo, "shared.txt", "pr and main one\n", "test: placeholder for the merge of the base");
  const done = write(repo, "done.txt", "done\n", "fix: the merge of the base is resolved");
  const unit = JSON.parse(readFileSync(unitFile, "utf8"));
  const task = { title: `Mend 1 in feat/x: resolve the conflicts the merge of origin/main left at ${earlierMerge.slice(0, 7)}`, stages: [], gateSources: {}, lenses: {}, headSha: done, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: done } };
  const { baseMerges: _dropped, ...rest } = unit;
  writeFileSync(unitFile, `${JSON.stringify({ ...rest, baseSha: recordedBase === "merge" ? earlierMerge : prHead, commits: [placeholder, done], tasks: [task] }, null, 2)}\n`);

  if (publishRun) {
    const opened = run("run", "open", "--kind", "publish");
    assert.equal(opened.code, 0, outputOf(opened));
  }
  // The base moves again, with a change that conflicts with the placeholder's resolution.
  const newBase = onMain(repo, "main two\n");
  return { repo, run, unitFile, prHead, earlierMerge, placeholder, done, newBase };
}

describe("a fix unit that merged its base before", () => {
  for (const recordedBase of ["pr-head", "merge"]) {
    test(`pb unit rebase merges the conflicting new base, keeps the recorded commits and records every base merge (baseSha at the ${recordedBase})`, () => {
      const { repo, run, unitFile, prHead, earlierMerge, placeholder, done, newBase } = unitWithUnrecordedBaseMerge({ recordedBase });

      const result = run("unit", "rebase");

      assert.equal(result.code, 0, outputOf(result));
      assert.deepEqual(pbJson(result.stdout).conflictsLeft, ["shared.txt"]);
      const merge = git(repo, "rev-parse", "HEAD");
      assert.equal(git(repo, "log", "-1", "--format=%P").split(" ")[1], newBase, "HEAD is a merge of the new base");
      const unit = JSON.parse(readFileSync(unitFile, "utf8"));
      assert.equal(unit.baseSha, recordedBase === "merge" ? earlierMerge : prHead, "the unit's start stays where it was");
      assert.equal(unit.fixBase, newBase);
      assert.deepEqual(unit.commits.slice(0, 2), [placeholder, done]);
      assert.deepEqual(unit.tasks.map(({ headSha }) => headSha), [done]);
      assert.deepEqual(unit.baseMerges.map(({ sha }) => sha), [earlierMerge, merge]);
      assert.ok(!unit.commits.includes(newBase), "the base's own commits are not the unit's");
    });
  }

  test("after the merge pb unit status accepts the history, and pb status --action hands out the resolving task, never publish", () => {
    const { repo, run } = unitWithUnrecordedBaseMerge({ recordedBase: "merge" });
    assert.equal(run("unit", "rebase").code, 0);
    const merge = git(repo, "rev-parse", "--short=7", "HEAD");

    const status = run("unit", "status");
    const action = run("status", "--action");
    const publish = run("run", "open", "--kind", "publish");

    assert.equal(status.code, 0, outputOf(status));
    assert.equal(action.code, 0, outputOf(action));
    const text = pbJson(action.stdout).action;
    assert.ok(!text.includes("--kind publish"), text);
    assert.ok(text.includes("shared.txt"), text);
    assert.ok(text.includes(`left at ${merge}`), `the task names the newest merge: ${text}`);
    assert.equal(publish.code, 1, outputOf(publish));
    assert.match(outputOf(publish), /conflict markers are left in shared\.txt/);
  });

  test("a base merged by hand after going back is taken as it is", () => {
    const { repo, run, unitFile, placeholder, done, newBase } = unitWithUnrecordedBaseMerge({ recordedBase: "merge" });
    try {
      git(repo, "merge", "-q", "--no-edit", "origin/main");
    } catch {
      write(repo, "shared.txt", "pr, main one and main two\n", "Merge origin/main, resolved");
    }

    const result = run("unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    const unit = JSON.parse(readFileSync(unitFile, "utf8"));
    assert.equal(unit.fixBase, newBase);
    assert.deepEqual(unit.commits.slice(0, 2), [placeholder, done]);
  });

  test("the code run that mends the merge's conflicts starts, and once its base is in it is not named again", () => {
    const { repo, run, unitFile, newBase } = unitWithUnrecordedBaseMerge({ recordedBase: "merge" });
    assert.equal(run("unit", "rebase").code, 0);
    openableAsChore(unitFile);
    writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Mend 2: resolve the conflicts" }));

    const opened = run("run", "open", "--kind", "code");

    assert.equal(opened.code, 0, outputOf(opened));
    assert.ok(existsSync(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json")), "the mend run stands");
    assert.match(pbJson(run("status", "--action").stdout).action, /inside this run/);
    write(repo, "shared.txt", "pr, main one and main two\n", "Resolve the base merge's conflicts");
    assert.equal(run("unit", "status").code, 0);
    assert.equal(JSON.parse(readFileSync(unitFile, "utf8")).fixBase, newBase);
    const action = pbJson(run("status", "--action").stdout).action;
    assert.ok(!/unit status|inside this run/.test(action), action);
  });

  test("a code run with nothing of its own on a fix unit whose base is in is not sent to pb unit status", () => {
    const { repo, run, unitFile } = unitWithUnrecordedBaseMerge({ recordedBase: "merge" });
    try {
      git(repo, "merge", "-q", "--no-edit", "origin/main");
    } catch {
      write(repo, "shared.txt", "pr, main one and main two\n", "Merge origin/main, resolved");
    }
    assert.equal(run("unit", "status").code, 0);
    openableAsChore(unitFile);
    writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "next" }));

    assert.equal(run("run", "open", "--kind", "code").code, 0);
    const action = pbJson(run("status", "--action").stdout).action;

    assert.ok(!/unit status/.test(action), action);
  });

  test("with its publish run open, the conflicting base is taken in, pb ends that run itself and hands out the resolving task", () => {
    const { repo, run } = unitWithUnrecordedBaseMerge({ recordedBase: "merge", publishRun: true });
    const before = pbJson(run("status", "--action").stdout).action;
    assert.match(before, /unit status/, before);
    assert.ok(!before.includes("pb.mjs publish"), before);

    const status = run("unit", "status");
    const action = pbJson(run("status", "--action").stdout).action;

    assert.equal(status.code, 0, outputOf(status));
    assert.ok(!existsSync(join(repo.dir, ".pairingbuddy", "run", "task")), "the publish run was ended");
    assert.match(pbJson(status.stdout).next, /run open --kind code/);
    assert.match(action, /run open --kind code[\s\S]*shared\.txt|shared\.txt[\s\S]*run open --kind code/, action);
    assert.ok(!/human decides|--kind publish/.test(action), action);
  });

  test("a publish run that finds the markers already there is ended by pb unit status, never left to the human", () => {
    const { repo, run, unitFile } = unitWithUnrecordedBaseMerge({ recordedBase: "merge", publishRun: true });
    assert.throws(() => git(repo, "merge", "-q", "--no-edit", "origin/main"), "the merge conflicts");
    git(repo, "add", "shared.txt");
    git(repo, "commit", "-q", "--no-verify", "-m", "merge left marked");
    const unit = JSON.parse(readFileSync(unitFile, "utf8"));
    const merge = { sha: git(repo, "rev-parse", "HEAD"), target: "origin/main", files: ["shared.txt"] };
    writeFileSync(unitFile, JSON.stringify({ ...unit, mergeConflicts: [...unit.mergeConflicts, merge] }));

    const before = pbJson(run("status", "--action").stdout).action;
    const status = run("unit", "status");
    const after = pbJson(run("status", "--action").stdout).action;

    assert.match(before, /unit status/, before);
    assert.ok(!/human decides/.test(before), before);
    assert.equal(status.code, 0, outputOf(status));
    assert.ok(!existsSync(join(repo.dir, ".pairingbuddy", "run", "task")), "the publish run was ended");
    assert.match(after, /run open --kind code/, after);
  });

  test("a publish run waiting at G:publish names the base take-in first, never the publish question", () => {
    const { repo, run } = unitWithUnrecordedBaseMerge({ recordedBase: "merge", publishRun: true });
    updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, needsHuman: { gate: "G:publish", reason: "publish the unit?", seq: 1 } }));

    const action = pbJson(run("status", "--action").stdout).action;
    const auto = pbJson(pbWithEnv(repo, { PAIRINGBUDDY_GATE_POLICY: "auto" }, "status", "--action").stdout);

    assert.match(action, /unit status/, action);
    assert.ok(!action.includes("G:publish") && !action.includes("publish the unit"), action);
    assert.match(auto.action, /unit status/, `under auto the take-in is the step, and the unit is not set aside: ${JSON.stringify(auto)}`);
    assert.ok(!auto.humanHolds, JSON.stringify(auto));
  });
});
