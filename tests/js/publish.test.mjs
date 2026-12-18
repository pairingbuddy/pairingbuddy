// pb publish. Titles are the test case ids from .pairingbuddy/scenarios.json. Each describe is one scenario. The setup is
// publishableUnit in publishable-unit-fixture.mjs and the recording gh in gh-shim-fixture.mjs.
import "./isolated-tmpdir.mjs";
import { describe } from "node:test";
import { test } from "./test-parts.mjs";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { targetBranch } from "../../shared-node/publish.mjs";
import { publishBinding, publishVoidReason } from "../../shared-node/gates.mjs";
import { REBUILD_SUBJECT } from "../../shared-node/generated-files.mjs";
import { withStageStatus } from "../../shared-node/stage-graph.mjs";
import { FAKE_PR_URL, flagValues, GH_FAILURE, viewEnv } from "./gh-shim-fixture.mjs";
import { pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { recordedAnswer, runTap, sha256 } from "./tap-fixture.mjs";
import { ACCEPT_CONFIG, CONFIG_GATE, configQuestion } from "../../shared-node/config-wait.mjs";
import { violations } from "./schema-check.mjs";
import { CLEAN_BODY, CLEAN_TITLE, DRAFT_KEY, commitMore, approvedThroughTap, evalGate, git, gitConfigPath, readUnitRecord, REFUSED, unitFile } from "./publish-fixture.mjs";
import { readFileSync as readJsonFile } from "node:fs";
import { ledgerFile as ledgerPathOf } from "./publishable-unit-fixture.mjs";

const readLedger = (repo) => JSON.parse(readJsonFile(ledgerPathOf(repo), "utf8"));
import {
  OTHER_UNIT_REF, PLAN, RUN_FILES, SAFETY_NET,
  changeLedger, changeUnit, divergeRemote, localRefs, makePrivateRefs, planFile, privateRefsOf, publishableUnit, publishUnit,
  installPrePushHook, planBecomesDirectoryAtPush, prLinePattern, remoteRef, remoteRefs, runFile, taskRecord, unitWithRecordedPr, withPlan,
} from "./publishable-unit-fixture.mjs";

// Publishes a fresh publishable unit and returns what the tests look at.
function published({ ghEnv = {}, ...options } = {}) {
  const unit = publishableUnit(options);
  const { gh, result } = publishUnit(unit, ghEnv);
  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  const [create] = gh.prCreates();
  assert.ok(create, "gh pr create was called");
  return { ...unit, gh, result, printed: JSON.parse(result.stdout), argv: create.argv, create };
}

// Runs pb publish on the unit and checks what every refusal has in common: exit 1, the reason on stderr, nothing pushed,
// no gh call, the unit still there. Returns the stderr for the test's own check of the reason.
function refused(unit) {
  const { gh, result } = publishUnit(unit);

  assert.equal(result.code, REFUSED, `pb publish refuses with exit 1, stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), null, "nothing was pushed to the remote");
  assert.deepEqual(gh.calls(), [], "no gh call was made");
  assert.ok(existsSync(unitFile(unit.repo)), "unit.json is still there");
  return result.stderr;
}

// The arguments of every `git push` that ran, read from a GIT_TRACE file. Only git's own "built-in: git push" lines count.
const tracedPushes = (traceFile) => readFileSync(traceFile, "utf8").split("\n")
  .filter((line) => line.includes("built-in: git push"))
  .map((line) => line.slice(line.indexOf("built-in: git ") + "built-in: git ".length).split(" "));
const newTraceFile = () => join(mkdtempSync(join(tmpdir(), "pb-git-trace-")), "trace.txt");

describe("publish-happy-path", () => {
  test("pushes-branch-with-upstream", () => {
    const { repo, head, branch } = published();

    assert.equal(remoteRef(repo, `refs/heads/${branch}`), head, "the unit branch is on the remote at HEAD");
    assert.equal(git(repo, "rev-parse", "--abbrev-ref", `${branch}@{upstream}`), `origin/${branch}`, "the local branch tracks origin");
  });

  test("opens-pr-with-body-file-title-head-base", () => {
    const { gh, branch, argv, create, printed } = published();

    assert.equal(gh.prCreates().length, 1, "exactly one pr create");
    assert.equal(flagValues(argv, "--title").join(), CLEAN_TITLE, "--title is the draft title");
    assert.equal(flagValues(argv, "--head").join(), branch, "--head is the unit branch");
    assert.equal(flagValues(argv, "--base").join(), "main", "--base is the target");
    const [bodyFile] = flagValues(argv, "--body-file");
    assert.match(bodyFile, /run[\\/]pr-body\.\d+\.snapshot\.md$/, `--body-file names a snapshot of the body inside run/, got ${bodyFile}`);
    assert.equal(existsSync(bodyFile), false, "the snapshot is removed afterwards");
    assert.equal(create.bodyFile, CLEAN_BODY, "the body file is unchanged");
    assert.equal(printed.url, FAKE_PR_URL, "the JSON result has the url gh printed");
    assert.equal(printed.result, "published", "the JSON result says the PR was published");
  });

  test("ready-pr-without-draft-flag-when-policy-not-auto", () => {
    const { argv } = published({ mode: "default", env: { PAIRINGBUDDY_GATE_POLICY: "auto" } });

    assert.equal(argv.includes("--draft"), false, "no --draft, whatever the CLI's environment says");
  });

  test("draft-flag-under-auto-policy-from-ledger", () => {
    const unit = publishableUnit({ mode: "auto" });
    assert.equal(unit.repo.ledger().policy.mode, "auto", "the gate hook recorded auto");

    const { gh, result } = publishUnit(unit, { PAIRINGBUDDY_GATE_POLICY: "default" });

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(gh.prCreates()[0].argv.filter((arg) => arg === "--draft").length, 1, "--draft, whatever the CLI's environment says");
  });

  // The rule (verbatim, in order; none, no --label) is publish-steps.test.mjs's; this is the draft's labels reaching gh.
  test("labels-passed-through-unchanged", () => {
    const labelled = published({ labels: ["Needs Review", "area:cli", "z"] });

    assert.deepEqual(flagValues(labelled.argv, "--label"), ["Needs Review", "area:cli", "z"], "each label verbatim, in order");
  });
});

describe("publish-evidence-refusals", () => {
  test("refuses-plan-task-box-without-record", () => {
    for (const mark of [" ", "x"]) {
      const unit = publishableUnit({ tasks: [{ title: "Task A" }] });
      withPlan(unit.repo, `# Plan\n\n## Phase one\n\n#### PR: Export\n\n- [x] Task A\n- [${mark}] Task B\n\n#### PR: Other\n\n- [ ] Task C\n`);

      const stderr = refused(unit);

      assert.match(stderr, /Task B/, `the refusal names the plan box [${mark}] with no record`);
      assert.doesNotMatch(stderr, /Task C/, "a box under another heading is not this unit's");
    }
  });

  // The draft stage runs the full suite when none ran on HEAD, so the session gets it rerun with no human: once.
  test("stale-suite-sends-back-to-draft-once: no passing suite on HEAD sends the run back to the draft stage, then a second time asks the human", () => {
    const old = "a".repeat(40);
    const unit = publishableUnit({ fullSuite: { passed: true, head: old } });

    const first = refused(unit);

    assert.match(first, /sent back to the "write the pull request" step, which runs the full suite on HEAD/);
    assert.doesNotMatch(first, /pb test --full/, "the session needs no human for the first rerun");
    const ledger = unit.repo.ledger();
    assert.equal(ledger.stages.find(({ name }) => name === "pr-draft").status, "redo");
    assert.equal("G:publish" in ledger.gates, false, "the approval is voided, so the new draft is approved again");
    assert.deepEqual(ledger.sentBack.map(({ from, to }) => ({ from, to })), [{ from: "publish", to: "pr-draft" }]);

    // The draft stage ran again, and HEAD still has no suite (say it moved again): the stale suite is the human's now.
    changeLedger(unit.repo, (current) => withStageStatus(current, "pr-draft", "done"));
    approvedThroughTap(unit.repo);
    const second = refused(unit);

    assert.match(second, /pb test --full/, "a second stale suite is the human's");
    assert.equal(unit.repo.ledger().sentBack.length, 1);
  });

  test("snapshot-says-suite-missing: in a publish run, pb snapshot says whether a full suite still has to run on HEAD", () => {
    const unit = publishableUnit({ fullSuite: { passed: true, head: "a".repeat(40) } });
    appendFileSync(join(unit.repo.dir, ".git", "info", "exclude"), "fake.mjs\n");
    writeFileSync(join(unit.repo.dir, "fake.mjs"), "process.exit(0);\n");

    const before = pb(unit.repo, "snapshot");
    assert.equal(before.code, 0, before.stderr);
    assert.equal(JSON.parse(before.stdout).suiteMissing, true, "no suite ran on HEAD");

    assert.equal(pb(unit.repo, "test", "--full").code, 0);
    const after = pb(unit.repo, "snapshot");

    assert.equal(JSON.parse(after.stdout).suiteMissing, false, "the publish run's own suite ran on HEAD");
  });

  test("snapshot-writes-the-unit-summary: in a publish run, pb snapshot writes the unit record told short for the lenses", () => {
    const unit = publishableUnit({ fullSuite: { passed: true, head: "a".repeat(40) } });

    const run = pb(unit.repo, "snapshot");

    assert.equal(run.code, 0, run.stderr);
    const summary = JSON.parse(readFileSync(join(unit.repo.dir, ".pairingbuddy", "run", "unit-summary.json"), "utf8"));
    assert.deepEqual(summary.tasks.map(({ title }) => title), readUnitRecord(unit.repo).tasks.map(({ title }) => title), "each task of the unit is in it");
  });

  test("stale-suite-with-another-refusal-stays: a stale suite beside another refusal sends nothing back", () => {
    const unit = publishableUnit({ fullSuite: { passed: true, head: "a".repeat(40) }, dirty: true });

    const stderr = refused(unit);

    assert.match(stderr, /uncommitted/);
    assert.match(stderr, /pb test --full/);
    assert.equal(unit.repo.ledger().sentBack, undefined, "nothing was sent back");
    assert.ok("G:publish" in unit.repo.ledger().gates, "the approval stands");
  });

  test("full-suite-in-publish-run-counts: a stale task suite, then pb test --full passing at HEAD in the publish run, publishes", () => {
    const unit = publishableUnit({ fullSuite: { passed: true, head: "a".repeat(40) } });
    appendFileSync(join(unit.repo.dir, ".git", "info", "exclude"), "fake.mjs\n");
    writeFileSync(join(unit.repo.dir, "fake.mjs"), "process.exit(0);\n");

    const full = pb(unit.repo, "test", "--full");
    assert.equal(full.code, 0, `pb test --full: ${full.stderr}`);
    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).result, "published");
  });

  test("reworded-head-keeps-suite: the unit's last commit reworded (same tree), the task suite at the old head still counts", () => {
    const unit = publishableUnit({ approval: "none" });
    git(unit.repo, "commit", "-q", "--amend", "--no-verify", "-m", "reworded");
    const newHead = git(unit.repo, "rev-parse", "HEAD");
    changeUnit(unit.repo, { commits: readUnitRecord(unit.repo).commits.map((sha) => (sha === unit.head ? newHead : sha)) });
    evalGate(unit.repo);
    const approved = pb(unit.repo, "human", "approve", "G:publish");
    assert.equal(approved.code, 0, approved.stderr);

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  });

  test("refuses-dirty-tree", () => {
    const unit = publishableUnit({ dirty: true });
    writeFileSync(join(unit.repo.dir, ".pairingbuddy", "scratch.txt"), "ignored\n");

    const stderr = refused(unit);

    assert.match(stderr, /uncommitted\.txt/, "the refusal lists the untracked source file");
    assert.doesNotMatch(stderr, /scratch\.txt/, "a file under gitignored .pairingbuddy/ is not listed");
  });

  test("refuses-changed-config-hashes", () => {
    const changes = {
      "test-config.json": (repo) => appendFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "\n"),
      "git-config.json": (repo) => writeFileSync(gitConfigPath(repo), JSON.stringify({ pr: { base_branch: "main" }, changed: true })),
    };
    for (const [file, change] of Object.entries(changes)) {
      const unit = publishableUnit();
      change(unit.repo);

      const stderr = refused(unit);

      assert.match(stderr, new RegExp(file.replace(".", "\\.")), `the refusal names ${file}`);
    }
  });

  // The live T4d publish: the human accepted a changed test-config.json in the unit's code run, which then ended and was
  // kept under reports/runs/. The publish run opened with the new hash; the unit still had the old one.
  const acceptedInKeptRun = (unitKeyOf) => {
    const unit = publishableUnit();
    const { configHash } = readUnitRecord(unit.repo);
    const configPath = join(unit.repo.dir, ".pairingbuddy", "test-config.json");
    appendFileSync(configPath, "\n");
    const newHash = sha256(readFileSync(configPath, "utf8"));
    changeLedger(unit.repo, () => ({ configHash: newHash }));
    const kept = join(unit.repo.dir, ".pairingbuddy", "reports", "runs", "code-run-1");
    mkdirSync(kept, { recursive: true });
    writeFileSync(join(kept, "ledger.json"), JSON.stringify({ kind: "code", configHash: newHash, configAcceptances: [{ oldHash: configHash, newHash, seq: 7 }] }));
    writeFileSync(join(kept, "kept.json"), JSON.stringify({ unit: unitKeyOf(readUnitRecord(unit.repo)), endedAt: "2026-11-23T20:28:07.351Z" }));
    return unit;
  };

  test("a test-config change the human accepted in this unit's kept run does not refuse", () => {
    const unit = acceptedInKeptRun(({ branch, baseSha }) => `${branch} ${baseSha}`);

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  });

  test("a test-config change accepted in another unit's kept run still refuses", () => {
    const unit = acceptedInKeptRun(({ baseSha }) => `feat/other ${baseSha}`);

    assert.match(refused(unit), /test-config\.json/, "the refusal names test-config.json");
  });

  test("pb human accept with a unit open moves the unit's hash too, so publish does not refuse", () => {
    const unit = publishableUnit();
    const { configHash } = readUnitRecord(unit.repo);
    const configPath = join(unit.repo.dir, ".pairingbuddy", "test-config.json");
    appendFileSync(configPath, "\n");
    const newHash = sha256(readFileSync(configPath, "utf8"));

    const accepted = pb(unit.repo, "human", "accept");

    assert.equal(accepted.code, 0, `pb human accept: ${accepted.stderr}`);
    const record = readUnitRecord(unit.repo);
    assert.equal(record.configHash, newHash, "the unit pins the accepted hash");
    assert.deepEqual(record.configAcceptances, [JSON.parse(accepted.stdout).config], "the unit records the acceptance");
    assert.equal(record.configAcceptances[0].oldHash, configHash, "from the hash the unit opened with");
    const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/unit.schema.json", import.meta.url), "utf8"));
    assert.deepEqual(violations(schema, record), [], "the record validates against the unit schema");
    const { result } = publishUnit(unit);
    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  });

  test("the human's Accept to the changed test-config, through the tap, moves the unit's hash too, so publish does not refuse", () => {
    const unit = publishableUnit();
    const { configHash } = readUnitRecord(unit.repo);
    const configPath = join(unit.repo.dir, ".pairingbuddy", "test-config.json");
    appendFileSync(configPath, "\n");
    const newHash = sha256(readFileSync(configPath, "utf8"));
    changeLedger(unit.repo, (ledger) => ({ needsHuman: { gate: CONFIG_GATE, reason: "test-config.json changed", seq: ledger.seq + 1, askedAt: new Date().toISOString(), question: configQuestion() } }));

    runTap(unit.repo, recordedAnswer(unit.repo, configQuestion(), ACCEPT_CONFIG));

    const record = readUnitRecord(unit.repo);
    assert.equal(record.configHash, newHash, "the unit pins the accepted hash");
    assert.equal(record.configAcceptances?.length, 1, "the unit records the acceptance");
    assert.equal(record.configAcceptances[0].oldHash, configHash, "from the hash the unit opened with");
    const { result } = publishUnit(unit);
    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  });

  test("refuses-without-valid-publish-approval", () => {
    const approvals = [
      ["none", null],
      ["another answer", { source: "human", answer: "redo" }],
    ];
    for (const [name, record] of approvals) {
      const unit = publishableUnit({ approval: "none" });
      if (record !== null) changeLedger(unit.repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": record } }));

      const stderr = refused(unit);

      assert.match(stderr, /pb gate eval|pb human approve/, `the refusal points at the way to approve (${name})`);
    }
  });

  test("refuses-approval-bound-to-other-head-body-base-or-target", () => {
    const changes = {
      "a new commit after the approval": { change: (repo) => commitMore(repo, "after"), reason: /HEAD moved/ },
      "an edited pr-body.md": { change: (repo) => appendFileSync(join(repo.dir, ".pairingbuddy", "run", "pr-body.md"), "More words.\n"), reason: /pr-body\.md/ },
      "a different base": { change: (repo) => changeUnit(repo, { base: "elsewhere" }), reason: /base changed/ },
      "a different configured target": { change: (repo) => writeFileSync(gitConfigPath(repo), JSON.stringify({ pr: { base_branch: "integration" } })), reason: /target changed/ },
    };
    for (const [name, { change, reason }] of Object.entries(changes)) {
      const unit = publishableUnit();
      change(unit.repo);

      const stderr = refused(unit);

      assert.match(stderr, reason, `the refusal says what the approval no longer matches (${name})`);
      const [voided] = unit.repo.ledger().voidedGates ?? [];
      assert.equal(voided?.gate, "G:publish", `the stale approval is kept in voidedGates (${name})`);
      assert.equal("G:publish" in unit.repo.ledger().gates, false, `the stale approval left the gates (${name})`);
    }
  });

  // Live, 2026-12-17: a clean take-in of the base before publishing lapsed the human's approval. The one wiring of the
  // rule (approval-carry.mjs) with real git: the approval carries past a clean merge of the base with a green suite on
  // it, and a commit after the merge lapses it.
  test("an approval carries past a clean take-in of the base and lapses on a commit after it", () => {
    const { repo } = publishableUnit();
    pushFromSecondClone(repo, "base-moved.txt");
    git(repo, "fetch", "-q", "origin");
    git(repo, "merge", "-q", "--no-edit", "origin/main");
    changeUnit(repo, { rebaseSuite: { passed: true, head: git(repo, "rev-parse", "HEAD") } });

    assert.equal(publishVoidReason(readLedger(repo), repo.dir), null, "a clean merge of the base keeps the approval");

    commitMore(repo, "after-merge");
    assert.match(publishVoidReason(readLedger(repo), repo.dir), /HEAD moved from \w{7} to \w{7}: a new commit \w{7} came after the approval/);
  });

  // Live, 2026-12-18: in a repo that declares generators, pb adds its own commit after a take-in that left the generated
  // files stale (rebuildAfterTakeIn), and that commit lapsed the approval at every base move. It carries when the
  // generators reproduce it from its parent; a hand edit of the outputs under the same subject does not.
  test("an approval carries past pb's rebuild of the generated files after a take-in, and lapses on a hand edit of them", () => {
    const { repo } = publishableUnit();
    const approved = readLedger(repo).gates["G:publish"];
    writeFileSync(gitConfigPath(repo), JSON.stringify({ ...JSON.parse(readFileSync(gitConfigPath(repo), "utf8")), generated: [{ command: "node gen.mjs", outputs: ["out.txt"] }] }));
    pushFromSecondClone(repo, "gen.mjs", 'import { readFileSync, writeFileSync } from "node:fs";\nwriteFileSync("out.txt", readFileSync("src.txt", "utf8").toUpperCase());\n');
    pushFromSecondClone(repo, "src.txt", "from the base\n");
    git(repo, "fetch", "-q", "origin");
    git(repo, "merge", "-q", "--no-edit", "origin/main");
    writeFileSync(join(repo.dir, "out.txt"), "FROM THE BASE\n");
    git(repo, "add", "out.txt");
    git(repo, "commit", "-q", "-m", REBUILD_SUBJECT);
    changeUnit(repo, { rebaseSuite: { passed: true, head: git(repo, "rev-parse", "HEAD") } });
    const shown = { headSha: approved.headSha, changeId: approved.changeId, base: approved.base, target: approved.target };

    assert.equal(publishVoidReason(readLedger(repo), repo.dir), null, "pb's rebuild after a clean take-in keeps the approval");
    assert.doesNotThrow(() => publishBinding(repo.dir, readLedger(repo), shown), "and the question shown before it still stands");

    git(repo, "reset", "-q", "--hard", "HEAD~1");
    writeFileSync(join(repo.dir, "out.txt"), "EDITED BY HAND\n");
    git(repo, "add", "out.txt");
    git(repo, "commit", "-q", "-m", REBUILD_SUBJECT);
    changeUnit(repo, { rebaseSuite: { passed: true, head: git(repo, "rev-parse", "HEAD") } });
    const handEdit = /the rebuild commit \w{7} is not what the generators make from its parent/;

    assert.match(publishVoidReason(readLedger(repo), repo.dir), handEdit);
    assert.throws(() => publishBinding(repo.dir, readLedger(repo), shown), handEdit);
  });

  // A commit on the branch that no task recorded (a session's fix-up, say) is not a guarantee: the full suite ran on it,
  // the leak scan reads it and the human saw it at G:publish. So it is published and listed, never refused.
  test("publishes-and-lists-commit-outside-a-task", () => {
    const unit = publishableUnit({ unrecordedCommit: true });
    const runId = "publish-run-outside";
    changeLedger(unit.repo, () => ({ runId }));

    const { printed } = (() => {
      const { gh, result } = publishUnit(unit);
      assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
      assert.equal(gh.prCreates().length, 1, "the PR is opened");
      return { printed: JSON.parse(result.stdout) };
    })();

    assert.deepEqual(printed.outsideTasks, [unit.head], "the result lists the commit no task recorded");
    const kept = JSON.parse(readFileSync(join(unit.repo.dir, ".pairingbuddy", "reports", "runs", runId, "kept.json"), "utf8"));
    assert.deepEqual(kept.outsideTasks, [unit.head], "the kept publish run lists it for the task report");
  });

  test("a publish with every commit in tasks lists none outside", () => {
    const { printed } = published();

    assert.equal(printed.outsideTasks, undefined, "nothing outside a task, nothing listed");
  });
});

describe("publish-target-base", () => {
  test("targets-configured-base-branch", () => {
    const { argv } = published({ baseBranch: "integration" });

    assert.deepEqual(flagValues(argv, "--base"), ["integration"], "--base is pr.base_branch");
  });

  test("publish-target-branch-is-unit-base-when-stacked", () => {
    const gitConfig = { pr: { base_branch: "develop" } };
    const unit = { base: "feat/first", stackedOn: { unit: "First", pr: "https://github.com/o/r/pull/1", branch: "feat/first" } };

    const target = targetBranch(gitConfig, unit);

    assert.equal(target, "feat/first", "a stacked unit targets its own base, not pr.base_branch");
  });
});

describe("publish-local-and-skip-modes", () => {
  test("publish-none-closes-unit-keeping-everything-local", () => {
    const unit = publishableUnit({ publishMode: "none" });
    withPlan(unit.repo);
    makePrivateRefs(unit.repo, unit.branch);

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).result, "local", "the result is local");
    assert.deepEqual(gh.calls(), [], "gh was not called");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), null, "nothing was pushed");
    for (const name of RUN_FILES) assert.equal(existsSync(runFile(unit.repo, name)), false, `${name} is closed`);
    assert.equal(git(unit.repo, "rev-parse", "HEAD"), unit.head, "the commits are kept");
    assert.equal(git(unit.repo, "rev-parse", "--verify", `refs/heads/${unit.branch}`), unit.head, "the branch is kept");
    assert.deepEqual(localRefs(unit.repo).sort(), privateRefsOf(unit.branch).sort(), "the refs/pairingbuddy refs remain");
    assert.equal(readFileSync(planFile(unit.repo), "utf8"), PLAN, "no PR: line is written");
  });

  // H3: closing the unit as done ends its work as surely as a push, so it reads the same green full suite on HEAD.
  for (const [kind, fullSuite] of [["no full suite on record", null], ["a failed full suite", { passed: false, failed: 1 }]]) {
    test(`publish-none-refuses-with-${kind.replaceAll(" ", "-")}`, () => {
      const unit = publishableUnit({ publishMode: "none", fullSuite });

      const { gh, result } = publishUnit(unit);

      assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}`);
      assert.match(result.stderr, /full.suite/i);
      assert.deepEqual(gh.calls(), [], "gh was not called");
      for (const name of RUN_FILES) assert.ok(existsSync(runFile(unit.repo, name)), `${name} remains`);
    });
  }

  test("stop-wins-over-publish-none", () => {
    const unit = publishableUnit({ publishMode: "none" });
    changeLedger(unit.repo, (ledger) => ({ stop: { code: "human-stopped", reason: "stopped by the human", seq: ledger.seq + 1 } }));

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}`);
    assert.match(result.stderr, /stopped by the human/, "the refusal quotes the stop reason");
    assert.deepEqual(gh.calls(), [], "gh was not called");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), null, "nothing was pushed");
    for (const name of RUN_FILES) assert.ok(existsSync(runFile(unit.repo, name)), `${name} remains`);
  });

  test("no-commits-skips-and-closes-unit", () => {
    const unit = publishableUnit({ commits: 0, approval: "none" });
    withPlan(unit.repo);

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).result, "skip", "the result is skip");
    assert.deepEqual(gh.calls(), [], "gh was not called");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), null, "nothing was pushed");
    for (const name of RUN_FILES) assert.equal(existsSync(runFile(unit.repo, name)), false, `${name} is closed`);
    assert.equal(readFileSync(planFile(unit.repo), "utf8"), PLAN, "no PR: line is written");
  });
});

describe("publish-never-merges-or-forces", () => {
  test("argv-has-no-force-or-merge", () => {
    const traceFile = newTraceFile();

    const { gh, head, branch, result } = published({ ghEnv: { GIT_TRACE: traceFile } });

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.deepEqual(gh.calls().map(({ argv }) => argv.slice(0, 2).join(" ")), ["pr create", "pr comment"], "the only gh calls are pr create then pr comment");
    const everyArg = gh.calls().flatMap(({ argv }) => argv);
    assert.equal(everyArg.includes("--force"), false, "no gh call passes --force");
    assert.equal(everyArg.includes("--merge"), false, "no gh call passes --merge");
    assert.deepEqual(tracedPushes(traceFile), [["push", "--", "origin", `${head}:refs/heads/${branch}`]], "one plain push of the approved SHA, no force flag");
  });

  test("rebased-branch-already-pushed-pushes-with-lease", () => {
    const traceFile = newTraceFile();
    const unit = publishableUnit();
    const head = git(unit.repo, "rev-parse", "HEAD");
    const beforeRebase = git(unit.repo, "commit-tree", `${head}^{tree}`, "-p", `${head}~1`, "-m", "the same change before a rebase");
    git(unit.repo, "push", "-q", "origin", `${beforeRebase}:refs/heads/${unit.branch}`);

    const { result } = publishUnit(unit, { GIT_TRACE: traceFile });

    assert.equal(result.code, 0, `pb publish replaces the branch's pre-rebase copy: ${result.stderr}`);
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), head, "the remote unit branch is at the approved HEAD");
    assert.deepEqual(tracedPushes(traceFile), [["push", `--force-with-lease=refs/heads/${unit.branch}:${beforeRebase}`, "--", "origin", `${head}:refs/heads/${unit.branch}`]], "one push, leased on the remote tip it read, so nothing else on the remote is overwritten");
  });

  test("diverged-remote-branch-refuses-without-forcing", () => {
    const unit = publishableUnit();
    const remoteSha = divergeRemote(unit.repo, unit.branch);

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}`);
    assert.match(result.stderr, /has commits this unit does not have, so origin refused the push/, "the refusal says the remote refused the push, in plain words");
    assert.equal(readLedger(unit.repo).stop?.why, `${unit.branch} on origin has commits this unit does not`, "a retry cannot help, so the run stops at once for the human");
    assert.equal(readLedger(unit.repo).retries?.publish?.used ?? 0, 0, "no publish attempt is used");
    assert.deepEqual(gh.calls(), [], "no gh call was made");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), remoteSha, "the remote ref is unchanged");
    assert.ok(existsSync(unitFile(unit.repo)), "the unit is intact");
  });
});

describe("publish-private-refs", () => {
  test("refused-publish-keeps-private-refs", () => {
    const unit = publishableUnit({ dirty: true });
    makePrivateRefs(unit.repo, unit.branch);

    refused(unit);

    assert.deepEqual(localRefs(unit.repo).sort(), privateRefsOf(unit.branch).sort(), "a refused publish keeps the local refs");
  });

  test("refs-pairingbuddy-never-pushed-and-deleted-locally", () => {
    const unit = publishableUnit();
    makePrivateRefs(unit.repo, unit.branch);
    git(unit.repo, "update-ref", OTHER_UNIT_REF, "HEAD");

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.deepEqual(remoteRefs(unit.repo), [], "the remote lists no refs/pairingbuddy ref");
    assert.deepEqual(localRefs(unit.repo), [OTHER_UNIT_REF], "only this unit's refs are deleted; another unit's ref survives");
  });
});

