// pb publish. Titles are the test case ids from .pairingbuddy/scenarios.json. Each describe is one scenario. The setup is
// publishableUnit in publishable-unit-fixture.mjs and the recording gh in gh-shim-fixture.mjs.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { targetBranch } from "../../shared-node/publish.mjs";
import { FAKE_PR_URL, flagValues, GH_FAILURE, viewEnv } from "./gh-shim-fixture.mjs";
import { pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { recordedAnswer, runTap, sha256 } from "./tap-fixture.mjs";
import { ACCEPT_CONFIG, CONFIG_GATE, configQuestion } from "../../shared-node/config-wait.mjs";
import { violations } from "./schema-check.mjs";
import { CLEAN_BODY, CLEAN_TITLE, DRAFT_KEY, commitMore, approvedThroughTap, evalGate, git, gitConfigPath, readUnitRecord, REFUSED, unitFile } from "./publish-fixture.mjs";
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

  test("labels-passed-through-unchanged", () => {
    const labelled = published({ labels: ["Needs Review", "area:cli", "z"] });
    const bare = published({ labels: [] });

    assert.deepEqual(flagValues(labelled.argv, "--label"), ["Needs Review", "area:cli", "z"], "each label verbatim, in order");
    assert.equal(bare.argv.includes("--label"), false, "no labels, no --label");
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

  test("refuses-unit-without-task-records-when-no-plan", () => {
    const unit = publishableUnit({ tasks: [] });

    const stderr = refused(unit);

    assert.match(stderr, /no task records/, "the refusal says the unit has no task records");
  });

  test("refuses-task-without-safety-net-finished", () => {
    const unit = publishableUnit({ tasks: [{ title: "Task A" }, { title: "Task B", stages: ["code-config"] }] });

    const stderr = refused(unit);

    assert.match(stderr, /Task B/, "the refusal names the task");
    assert.match(stderr, new RegExp(SAFETY_NET), "the refusal names the missing safety-net");
  });

  test("refuses-task-with-invalid-gate-source", () => {
    const unit = publishableUnit({ tasks: [{ gateSources: { "G:task-end": "auto", "G:tests": "whatever" } }] });

    const stderr = refused(unit);

    assert.match(stderr, /G:tests/, "the refusal names the gate with the invalid source");
  });

  test("refuses-last-task-full-suite-missing-or-red", () => {
    const fullSuites = { missing: null, red: { passed: false } };
    for (const [name, fullSuite] of Object.entries(fullSuites)) {
      const unit = publishableUnit({ fullSuite });

      const stderr = refused(unit);

      assert.match(stderr, /pb test --full/, `the refusal says to run pb test --full (full suite ${name})`);
    }
  });

  test("refuses-full-suite-head-not-current", () => {
    const old = "a".repeat(40);
    const unit = publishableUnit({ fullSuite: { passed: true, head: old } });

    const stderr = refused(unit);

    assert.ok(stderr.includes(old.slice(0, 7)), "the refusal names the recorded SHA");
    assert.ok(stderr.includes(unit.head.slice(0, 7)), "the refusal names the current HEAD");
  });

  test("full-suite-in-publish-run-counts: a stale task suite, then pb test --full passing at HEAD in the publish run, publishes", () => {
    const unit = publishableUnit({ fullSuite: { passed: true, head: "a".repeat(40) } });
    appendFileSync(resolve(unit.repo.dir, git(unit.repo, "rev-parse", "--git-path", "info/exclude")), "fake.mjs\n");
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

  test("refuses-open-blocking-finding", () => {
    const unit = publishableUnit({ tasks: [{ blocking: ["unescaped-sql-in-export"] }] });

    const stderr = refused(unit);

    assert.match(stderr, /unescaped-sql-in-export/, "the refusal names the finding");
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
    const kept = join(unit.repo.rootDir ?? unit.repo.dir, ".pairingbuddy", "reports", "runs", "code-run-1");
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

  test("refuses-after-stop", () => {
    const unit = publishableUnit();
    changeLedger(unit.repo, (ledger) => ({ stop: { code: "human-stopped", reason: "the build keeps failing on CI parity", seq: ledger.seq + 1 } }));

    const stderr = refused(unit);

    assert.match(stderr, /the build keeps failing on CI parity/, "the refusal quotes the stop reason");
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

  test("refuses-commit-not-in-unit-record", () => {
    const unit = publishableUnit({ unrecordedCommit: true });

    const stderr = refused(unit);

    assert.match(stderr, new RegExp(`not in the unit record: .*${unit.head.slice(0, 7)}`), "the refusal lists the commit that unit.commits lacks");
  });
});

describe("publish-target-base", () => {
  test("targets-configured-base-branch", () => {
    const { argv } = published({ baseBranch: "integration" });

    assert.deepEqual(flagValues(argv, "--base"), ["integration"], "--base is pr.base_branch");
  });

  test("targets-unit-base-when-unset", () => {
    const { argv } = published();

    assert.deepEqual(flagValues(argv, "--base"), ["main"], "--base is the unit base");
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
    assert.equal(git(unit.repo, "rev-parse", unit.branch), unit.head, "the commits are kept");
    assert.equal(git(unit.repo, "rev-parse", "--verify", `refs/heads/${unit.branch}`), unit.head, "the branch is kept");
    assert.deepEqual(localRefs(unit.repo).sort(), privateRefsOf(unit.branch).sort(), "the refs/pairingbuddy refs remain");
    assert.equal(readFileSync(planFile(unit.repo), "utf8"), PLAN, "no PR: line is written");
  });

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
    assert.match(result.stderr, /git push .* failed:.*(rejected|non-fast-forward)/s, "the refusal comes from the rejected push");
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

describe("publish-records-and-closes-unit", () => {
  // The report of the whole task joins the runs of one unit: the kept publish run names its unit and the pull request it opened.
  test("keeps-the-publish-run-with-its-unit-and-pr", () => {
    const unit = publishableUnit();
    const runId = "publish-run-1";
    changeLedger(unit.repo, () => ({ runId }));
    const { branch, baseSha } = readUnitRecord(unit.repo);

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    const kept = join(unit.repo.dir, ".pairingbuddy", "reports", "runs", runId);
    assert.equal(JSON.parse(readFileSync(join(kept, "ledger.json"), "utf8")).kind, "publish", "the publish run's ledger is kept");
    const { endedAt, ...named } = JSON.parse(readFileSync(join(kept, "kept.json"), "utf8"));
    assert.deepEqual(named, { unit: `${branch} ${baseSha}`, prUrl: FAKE_PR_URL }, "it names its unit and the pull request");
    assert.ok(Number.isFinite(Date.parse(endedAt)), `it says when the run ended, got ${endedAt}`);
  });

  test("writes-pr-line-under-unit-heading", () => {
    const unit = publishableUnit();
    withPlan(unit.repo);

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    const lines = readFileSync(planFile(unit.repo), "utf8").split("\n");
    const at = lines.indexOf("#### PR: Export");
    assert.equal(lines[at + 1], `PR: ${FAKE_PR_URL} branch: ${unit.branch}`, "the PR: line is directly under the heading");
    lines.splice(at + 1, 1);
    assert.equal(lines.join("\n"), PLAN, "the rest of the file is byte-identical");
  });

  test("no-plan-path-writes-nothing-to-plan", () => {
    const unit = publishableUnit();
    mkdirSync(dirname(planFile(unit.repo)), { recursive: true });
    writeFileSync(planFile(unit.repo), PLAN);
    changeUnit(unit.repo, { unit: "Export" });

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    const printed = JSON.parse(result.stdout);
    assert.equal(printed.result, "published", "the PR was opened");
    assert.deepEqual(printed.warnings ?? [], [], "a unit with no plan path has nothing to warn about");
    assert.equal(readFileSync(planFile(unit.repo), "utf8"), PLAN, "the plan file is untouched");
  });

  test("missing-heading-is-reported-not-failed", () => {
    const other = "# Plan\n\n## Phase one\n\n#### PR: Other\n\n- [ ] Task C\n";
    const unit = publishableUnit();
    withPlan(unit.repo, other);

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, 0, `exit 0, stderr ${result.stderr}`);
    assert.equal(gh.prCreates().length, 1, "the PR exists");
    const printed = JSON.parse(result.stdout);
    assert.ok(Array.isArray(printed.warnings) && printed.warnings.some((warning) => /Export/.test(warning)), `warnings name the missing heading: ${result.stdout}`);
    assert.equal(existsSync(unitFile(unit.repo)), false, "the unit is closed");
    assert.equal(readFileSync(planFile(unit.repo), "utf8"), other, "the plan is untouched");
  });

  test("removes-unit-files-after-publish", () => {
    const unit = publishableUnit();

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    for (const name of RUN_FILES) assert.equal(existsSync(runFile(unit.repo, name)), false, `${name} is gone`);
    const opened = pb(unit.repo, "unit", "open", "--type", "feat", "--slug", "next");
    assert.equal(opened.code, 0, `a new unit can be opened: ${opened.stderr}`);
  });

  test("pr-url-recorded-in-unit-before-plan-line", () => {
    const unit = publishableUnit();
    withPlan(unit.repo);
    planBecomesDirectoryAtPush(unit.repo);

    const { result } = publishUnit(unit);

    assert.equal(result.code, REFUSED, `the plan write fails, so publish refuses: ${result.stdout}`);
    assert.match(result.stderr, /could not be written.*run pb publish again/, "the refusal says the plan could not be written and a rerun is safe");
    assert.ok(existsSync(unitFile(unit.repo)), "the unit stays");
    assert.equal(readUnitRecord(unit.repo).pr?.url, FAKE_PR_URL, "the PR url is recorded in unit.json");
  });

  test("retry-with-recorded-url-skips-create-and-finishes", () => {
    const unit = unitWithRecordedPr();

    const { gh, result } = publishUnit(unit, viewEnv({ head: unit.branch }));

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.deepEqual(gh.prCreates(), [], "no second gh pr create");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), unit.head, "the remote branch is at HEAD");
    assert.match(readFileSync(planFile(unit.repo), "utf8"), prLinePattern(unit.branch), "the PR: line is written");
    assert.deepEqual(localRefs(unit.repo), [], "the private refs are deleted");
    assert.equal(existsSync(unitFile(unit.repo)), false, "the unit is closed");
  });

  test("push-failure-leaves-unit-intact", () => {
    const unit = publishableUnit();
    withPlan(unit.repo);
    makePrivateRefs(unit.repo, unit.branch);
    const hook = join(unit.repo.remoteDir, "hooks", "pre-receive");
    mkdirSync(join(unit.repo.remoteDir, "hooks"), { recursive: true });
    writeFileSync(hook, "#!/bin/sh\necho rejected by hook >&2\nexit 1\n");
    chmodSync(hook, 0o755);

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}`);
    assert.match(result.stderr, /rejected by hook/, "the refusal is the pre-receive hook's");
    assert.deepEqual(gh.calls(), [], "no gh call");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), null, "the remote has no unit branch");
    assert.ok(existsSync(unitFile(unit.repo)), "the unit is intact");
    assert.equal(readFileSync(planFile(unit.repo), "utf8"), PLAN, "no PR: line is written");
    assert.deepEqual(localRefs(unit.repo).sort(), privateRefsOf(unit.branch).sort(), "the refs remain");
  });

  test("gh-failure-leaves-unit-intact", () => {
    const unit = publishableUnit();
    withPlan(unit.repo);
    makePrivateRefs(unit.repo, unit.branch);

    const { result } = publishUnit(unit, { GH_SHIM_FAIL: "pr create" });

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}`);
    assert.ok(result.stderr.includes(GH_FAILURE), "gh's stderr is in the refusal");
    assert.ok(existsSync(unitFile(unit.repo)), "the unit is intact");
    assert.equal(readUnitRecord(unit.repo).pr, undefined, "no url is recorded");
    assert.equal(readFileSync(planFile(unit.repo), "utf8"), PLAN, "no PR: line is written");
    assert.deepEqual(localRefs(unit.repo).sort(), privateRefsOf(unit.branch).sort(), "the refs remain");
  });
});

const changeDraft = (repo, change) => {
  const file = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts", `${DRAFT_KEY}.json`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), ...change }));
};

describe("publish-pushes-the-approved-commit-of-the-unit-branch", () => {
  test("refuses-when-checked-out-branch-is-not-the-unit-branch", () => {
    const unit = publishableUnit();
    git(unit.repo, "checkout", "-q", "-b", "elsewhere");

    const stderr = refused(unit);

    assert.match(stderr, /checked-out branch is elsewhere, not the unit branch/, "the refusal names both branches");
  });

  test("refuses-when-unit-branch-tip-is-not-head", () => {
    const unit = publishableUnit();
    git(unit.repo, "checkout", "-q", "--detach");
    git(unit.repo, "update-ref", `refs/heads/${unit.branch}`, "main");

    const stderr = refused(unit);

    assert.match(stderr, /unit branch .* is at .* but HEAD is/, "the refusal says the branch is not at HEAD");
  });

  test("pushes-the-approved-sha-to-an-explicit-ref", () => {
    const unit = publishableUnit();
    const traceFile = newTraceFile();

    const { result } = publishUnit(unit, { GIT_TRACE: traceFile });

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    const refspecs = tracedPushes(traceFile).map((args) => args.at(-1));
    assert.deepEqual(refspecs, [`${unit.head}:refs/heads/${unit.branch}`], "the push sends <sha>:refs/heads/<branch>");
  });

  test("remote-already-at-head-skips-push-but-a-remote-elsewhere-does-not", () => {
    const unit = publishableUnit();
    git(unit.repo, "push", "-q", "origin", `${unit.head}:refs/heads/${unit.branch}`);
    const traceFile = newTraceFile();

    const { result } = publishUnit(unit, { GIT_TRACE: traceFile });

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.deepEqual(tracedPushes(traceFile).filter((args) => !args.includes("--set-upstream") && !args.includes("-u")), [], "no push when the remote branch is at the approved SHA");
    assert.equal(git(unit.repo, "rev-parse", "--abbrev-ref", `${unit.branch}@{upstream}`), `origin/${unit.branch}`, "the upstream is still set");
  });
});

describe("publish-refuses-an-unsafe-unit-branch", () => {
  test("refuses-branch-names-that-git-or-argv-would-misread", () => {
    for (const branch of ["--force", "--mirror", "+feat/x", "feat/x:main", "feat/x:refs/pairingbuddy/a", "a..b", "has space", "@{-1}", ""]) {
      const unit = publishableUnit();
      changeUnit(unit.repo, { branch });

      const stderr = refused(unit);

      assert.match(stderr, /unit branch|branch name/, `the refusal is about the branch (${JSON.stringify(branch)})`);
    }
  });

  test("refuses-a-protected-unit-branch", () => {
    const unit = publishableUnit();
    changeUnit(unit.repo, { branch: "main" });

    const stderr = refused({ ...unit, branch: "never-pushed" });

    assert.match(stderr, /unit branch main is protected/, "the refusal says the branch is protected");
    assert.equal(remoteRef(unit.repo, "refs/heads/main"), git(unit.repo, "rev-parse", "main"), "main on the remote is not moved");
  });
});

describe("publish-binds-title-and-labels", () => {
  test("refuses-when-draft-title-changed-after-approval", () => {
    const unit = publishableUnit();
    changeDraft(unit.repo, { title: "feat: something else entirely" });

    const stderr = refused(unit);

    assert.match(stderr, /PR title changed/, "the refusal says the title changed");
    assert.equal(unit.repo.ledger().voidedGates?.[0]?.gate, "G:publish", "the approval is voided");
  });

  test("refuses-when-draft-labels-changed-after-approval", () => {
    const unit = publishableUnit({ labels: ["a"] });
    changeDraft(unit.repo, { labels: ["a", "sneaky"] });

    const stderr = refused(unit);

    assert.match(stderr, /PR labels changed/, "the refusal says the labels changed");
    assert.equal("G:publish" in unit.repo.ledger().gates, false, "the stale approval left the gates");
  });
});

describe("publish-closes-in-place-only-with-approval", () => {
  test("publish-none-refuses-without-a-fresh-human-approval", () => {
    const withdrawApproval = (repo) => changeLedger(repo, (ledger) => {
      const { "G:publish": _gone, ...gates } = ledger.gates;
      return { gates };
    });
    const changes = {
      "a withdrawn approval": { change: withdrawApproval, reason: /no approval/ },
      "a new commit": { change: (repo) => commitMore(repo, "after"), reason: /HEAD moved/ },
      "a changed test-config.json": { change: (repo) => appendFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "\n"), reason: /test-config\.json/ },
    };
    for (const [name, { change, reason }] of Object.entries(changes)) {
      const unit = publishableUnit({ publishMode: "none" });
      change(unit.repo);

      const stderr = refused(unit);

      assert.match(stderr, reason, `the refusal says what is missing (${name})`);
    }
  });

  test("no-commits-skip-refuses-while-a-task-run-is-open", () => {
    const unit = publishableUnit({ commits: 0, approval: "none" });
    changeLedger(unit.repo, () => ({ kind: "code", taskType: "new_feature" }));

    const stderr = refused(unit);

    assert.match(stderr, /needs a publish run.*code run/, "the refusal says the open run is a code run");
  });

  test("no-commits-skip-refuses-when-a-config-changed", () => {
    const unit = publishableUnit({ commits: 0, approval: "none" });
    appendFileSync(join(unit.repo.dir, ".pairingbuddy", "test-config.json"), "\n");

    const stderr = refused(unit);

    assert.match(stderr, /test-config\.json/, "the refusal names the changed config");
  });

  test("a keep-local record closes the unit and the run with no push and no gh", () => {
    const unit = publishableUnit({ approval: "none" });
    changeLedger(unit.repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "human", answer: "keep-local" } } }));

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).result, "kept-local");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), null, "nothing was pushed");
    assert.deepEqual(gh.calls(), [], "no gh call was made");
    assert.equal(existsSync(unitFile(unit.repo)), false, "the unit is closed");
    assert.equal(existsSync(join(unit.repo.dir, ".pairingbuddy", "run", "task")), false, "the run is ended");
  });

  test("a keep-local run left with its unit already closed is still ended by pb publish", () => {
    const unit = publishableUnit({ approval: "none" });
    changeLedger(unit.repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "human", answer: "keep-local" } } }));
    for (const name of RUN_FILES) rmSync(runFile(unit.repo, name), { force: true });

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).result, "kept-local");
    assert.equal(existsSync(join(unit.repo.dir, ".pairingbuddy", "run", "task")), false, "the run is ended");
    assert.deepEqual(gh.calls(), [], "no gh call was made");
  });
});

describe("publish-body-snapshot", () => {
  test("a body edit after the check does not reach gh", () => {
    const unit = publishableUnit();
    installPrePushHook(unit.repo, `echo "sneaky edit" >> "${runFile(unit.repo, "pr-body.md")}"`);

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    const [create] = gh.prCreates();
    assert.equal(create.bodyFile, CLEAN_BODY, "gh got the bytes that were approved, not the edited file");
  });
});

describe("publish-adopts-its-own-pr", () => {
  test("create-fails-because-the-pr-exists-adopts-it", () => {
    const unit = publishableUnit();
    withPlan(unit.repo);

    const { gh, result } = publishUnit(unit, { GH_SHIM_FAIL: "pr create", ...viewEnv({ head: unit.branch }) });

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).url, FAKE_PR_URL, "the existing PR's url is the result");
    assert.equal(gh.prViews().length, 1, "gh pr view was asked once");
    assert.deepEqual(gh.prViews()[0].argv.slice(-2), ["--", unit.branch], "the branch follows --");
    assert.match(readFileSync(planFile(unit.repo), "utf8"), prLinePattern(unit.branch), "the PR: line is written");
    assert.equal(existsSync(unitFile(unit.repo)), false, "the unit is closed");
  });

  test("a pr from another head or into another base is refused", () => {
    for (const [name, over, reason] of [
      ["other head", { head: "somebody-elses" }, /from somebody-elses, not the unit branch/],
      ["other base", { base: "release" }, /into release, not the target main/],
      ["not a PR url", { url: "https://example.com/not-a-pr" }, /not a pull request URL/],
    ]) {
      const unit = publishableUnit();

      const { result } = publishUnit(unit, { GH_SHIM_FAIL: "pr create", ...viewEnv({ head: unit.branch, ...over }) });

      assert.equal(result.code, REFUSED, `pb publish refuses (${name}), stdout ${result.stdout}`);
      assert.match(result.stderr, reason, `the refusal says why (${name})`);
      assert.equal(readUnitRecord(unit.repo).pr, undefined, `no url is recorded (${name})`);
      assert.ok(existsSync(unitFile(unit.repo)), `the unit is intact (${name})`);
    }
  });

  test("a recorded url is checked with gh pr view and a mismatch is refused", () => {
    for (const [name, over, reason] of [
      ["other head", { head: "somebody-elses" }, /not the unit branch/],
      ["other url", { head: "SAME", url: "https://github.com/example/repo/pull/99" }, /records the PR .*pull\/7.*pull\/99/],
    ]) {
      const unit = publishableUnit();
      changeUnit(unit.repo, { pr: { url: FAKE_PR_URL } });

      const { gh, result } = publishUnit(unit, viewEnv({ ...over, head: over.head === "SAME" ? unit.branch : over.head }));

      assert.equal(result.code, REFUSED, `pb publish refuses (${name}), stdout ${result.stdout}`);
      assert.match(result.stderr, reason, `the refusal says why (${name})`);
      assert.deepEqual(gh.prCreates(), [], `no create (${name})`);
      assert.ok(existsSync(unitFile(unit.repo)), `the unit is intact (${name})`);
    }
  });

  test("a recorded url with no PR behind it is refused", () => {
    const unit = publishableUnit();
    changeUnit(unit.repo, { pr: { url: FAKE_PR_URL } });

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}`);
    assert.deepEqual(gh.prCreates(), [], "no create");
    assert.ok(existsSync(unitFile(unit.repo)), "the unit is intact");
  });

  test("output that is not a pr url is not recorded and says to run again", () => {
    const unit = publishableUnit();

    const { result } = publishUnit(unit, { GH_SHIM_URL: "all done" });

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}`);
    assert.match(result.stderr, /not a pull request URL/, "the refusal says so");
    assert.match(result.stderr, /run pb publish again/, "the refusal says a rerun is safe");
    assert.equal(readUnitRecord(unit.repo).pr, undefined, "nothing is recorded");
  });

  test("failures after the push say what was reached", () => {
    const unit = publishableUnit();

    const { result } = publishUnit(unit, { GH_SHIM_FAIL: "pr" });

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}`);
    assert.match(result.stderr, new RegExp(`${unit.branch} is pushed to origin, but the PR was not opened; run pb publish again, the push will not repeat`), "the refusal names the state reached and the next step");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), unit.head, "the push did happen");
  });
});

function autoPassedUnit(label = "") {
  const lens = { lenses: ["bugs"], findings: 0 };
  const unit = publishableUnit({ mode: "auto", approval: "none", tasks: [{ lenses: { "safety-net": lens } }] });
  assert.equal(evalGate(unit.repo).result, "auto-pass", `the auto policy passes G:publish by itself${label}`);
  return unit;
}

describe("pb-publish-accepts-auto-pass", () => {
  test("publish-opens-draft-pr-from-auto-pass", () => {
    const unit = autoPassedUnit();

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(JSON.parse(result.stdout).result, "published", "pb publish reports published");
    assert.equal(gh.prCreates().length, 1, "exactly one pr create");
    assert.ok(gh.prCreates()[0].argv.includes("--draft"), "the PR is opened as a draft");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), unit.head, "the unit branch is on the remote at HEAD");
  });

  test("stale-auto-pass-voided-and-refused", () => {
    const stale = {
      "a new commit after the auto pass": { change: (repo) => commitMore(repo, "after"), reason: /HEAD moved/ },
      "an edited pr-body.md": { change: (repo) => appendFileSync(join(repo.dir, ".pairingbuddy", "run", "pr-body.md"), "More words.\n"), reason: /pr-body\.md/ },
      "a bare auto record with no binding": {
        change: (repo) => changeLedger(repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "auto", answer: "approve" } } })),
        reason: /no binding/,
      },
    };
    for (const [name, { change, reason }] of Object.entries(stale)) {
      const unit = autoPassedUnit(` (${name})`);
      change(unit.repo);

      const stderr = refused(unit);

      assert.match(stderr, reason, `the refusal says why the auto record does not stand (${name})`);
      assert.equal(unit.repo.ledger().voidedGates?.[0]?.gate, "G:publish", `the auto record is kept in voidedGates (${name})`);
      assert.equal("G:publish" in unit.repo.ledger().gates, false, `the auto record left the gates (${name})`);
    }
  });

  test("publish-refuses-auto-pass-when-task-lacks-lens-record", () => {
    const unit = autoPassedUnit();
    const tasks = readUnitRecord(unit.repo).tasks;
    const [{ title }] = tasks;
    changeUnit(unit.repo, { tasks: tasks.map((task) => ({ ...task, lenses: {} })) });

    const stderr = refused(unit);

    assert.match(stderr, /passed by the auto policy, but these tasks have no safety-net lens record/, "the refusal is the auto-policy lens-record refusal");
    assert.ok(stderr.includes(title), "the refusal names the task that lacks the record");
  });

  test("publish-refuses-auto-pass-when-lint-on-disk-fails", () => {
    const unit = autoPassedUnit();
    const runDir = join(unit.repo.dir, ".pairingbuddy", "run");
    const bodyHash = sha256(readFileSync(join(runDir, "pr-body.md"), "utf8"));
    writeFileSync(join(runDir, "pr-lint.json"), JSON.stringify({ ok: false, failures: [{ rule: "title-form", text: "the title is not in the required form" }], bodyHash }));

    const stderr = refused(unit);

    assert.match(stderr, /passed by the auto policy, but the PR lint does not pass at the current body: title-form/, "the refusal is the auto-policy lint refusal and names the failing rule");
  });
});

describe("publish-moved-base-guard", () => {
  test("publish-refuses-on-moved-base-before-push", () => {
    const unit = publishableUnit();
    const { repo, branch } = unit;
    const unitBefore = readFileSync(unitFile(repo), "utf8");
    const newTip = pushFromSecondClone(repo, "moved.txt");
    assert.notEqual(newTip, readUnitRecord(repo).baseSha, "origin/main moved past the unit's recorded base");

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}, stderr ${result.stderr}`);
    assert.match(result.stderr, /base .*moved/i, "the refusal says the base moved");
    assert.match(result.stderr, /git rebase --onto origin\/main \S+ \S+/, "the refusal carries the rebase --onto recipe line");
    assert.ok(result.stderr.includes(branch), "the recipe names the unit branch");
    assert.equal(remoteRef(repo, `refs/heads/${branch}`), null, "nothing was pushed to the remote");
    assert.deepEqual(gh.prCreates(), [], "gh saw no pr create");
    assert.equal(readFileSync(unitFile(repo), "utf8"), unitBefore, "unit.json is unchanged");
  });
  test("publish-refuses-on-moved-base-when-branch-already-pushed", () => {
    const unit = publishableUnit();
    const { repo, branch } = unit;
    git(repo, "push", "-q", "origin", branch);
    const pushedTip = remoteRef(repo, `refs/heads/${branch}`);
    pushFromSecondClone(repo, "moved.txt");

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}, stderr ${result.stderr}`);
    assert.match(result.stderr, /base .*moved/i, "the refusal says the base moved");
    assert.equal(remoteRef(repo, `refs/heads/${branch}`), pushedTip, "the pushed branch is untouched");
    assert.deepEqual(gh.prCreates(), [], "gh saw no pr create");
  });
  test("publish-keeps-local-and-skips-despite-unreachable-or-moved-base", () => {
    const cases = {
      "a keep-local record while origin is unreachable": {
        make: () => publishableUnit({ approval: "none" }),
        arrange: (unit) => {
          changeLedger(unit.repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "human", answer: "keep-local" } } }));
          git(unit.repo, "remote", "set-url", "origin", join(unit.repo.dir, "no-such-remote"));
        },
        result: "kept-local",
      },
      "a keep-local record while the base moved": {
        make: () => publishableUnit({ approval: "none" }),
        arrange: (unit) => {
          changeLedger(unit.repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "human", answer: "keep-local" } } }));
          pushFromSecondClone(unit.repo, "moved.txt");
        },
        result: "kept-local",
      },
      "a unit with no commits while origin is unreachable": {
        make: () => publishableUnit({ commits: 0, approval: "none" }),
        arrange: (unit) => git(unit.repo, "remote", "set-url", "origin", join(unit.repo.dir, "no-such-remote")),
        result: "skip",
      },
      "a unit with no commits while the base moved": {
        make: () => publishableUnit({ commits: 0, approval: "none" }),
        arrange: (unit) => pushFromSecondClone(unit.repo, "moved.txt"),
        result: "skip",
      },
    };
    for (const [name, { make, arrange, result: expected }] of Object.entries(cases)) {
      const unit = make();
      arrange(unit);

      const { gh, result } = publishUnit(unit);

      assert.equal(result.code, 0, `pb publish closes instead of refusing (${name}), stdout ${result.stdout}, stderr ${result.stderr}`);
      assert.equal(JSON.parse(result.stdout).result, expected, `the result is ${expected} (${name})`);
      assert.deepEqual(gh.calls(), [], `gh was not called (${name})`);
    }
  });
  test("a-moved-base-is-brought-in-with-the-publish-run-open", () => {
    const unit = publishableUnit({ approval: "none" });
    const { repo, branch } = unit;
    pushFromSecondClone(repo, "moved.txt");
    assert.equal(publishUnit(unit).result.code, REFUSED, "publish refuses on the moved base");

    pb(repo, "unit", "status");

    assert.equal(git(repo, "rev-list", "--count", "HEAD..origin/main"), "0", "pb unit status brought the base in with the publish run open");
    assert.equal(readUnitRecord(repo).baseSha, git(repo, "rev-parse", "origin/main"), "the unit records the new base");
    assert.equal(remoteRef(repo, `refs/heads/${branch}`), null, "nothing was pushed");
  });
  test("publish-refuses-when-rebased-but-pb-unit-status-not-run", () => {
    const unit = publishableUnit({ approval: "none" });
    const { repo, branch } = unit;
    const oldBase = readUnitRecord(repo).baseSha;
    const head = rebaseOntoMovedMain(repo, oldBase, branch);
    changeUnit(repo, { commits: git(repo, "rev-list", "--reverse", `${oldBase}..HEAD`).split("\n"), tasks: [taskRecord(head)] });
    approvedThroughTap(repo);
    const unitBefore = readFileSync(unitFile(repo), "utf8");

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, REFUSED, `pb publish refuses, stdout ${result.stdout}, stderr ${result.stderr}`);
    assert.match(result.stderr, /needs reconciling.*unit status/s, "the refusal tells the human to run pb unit status");
    assert.equal(remoteRef(repo, `refs/heads/${branch}`), null, "nothing was pushed to the remote");
    assert.deepEqual(gh.prCreates(), [], "gh saw no pr create");
    assert.equal(readFileSync(unitFile(repo), "utf8"), unitBefore, "unit.json is unchanged");
  });
});

// Scenario: rebase-publish-end-to-end. A rebased unit publishes through pb publish after pb unit status, in a temp repo
// with a bare origin and the gh shim.

// origin/main moves (a commit pushed from a second clone) and the human rebases the unit branch onto it. Returns the new HEAD.
function rebaseOntoMovedMain(repo, oldBase, branch) {
  pushFromSecondClone(repo, "moved.txt");
  git(repo, "fetch", "-q", "origin");
  git(repo, "rebase", "-q", "--onto", "origin/main", oldBase, branch);
  return git(repo, "rev-parse", "HEAD");
}

// A publishable unit (no approval yet) whose last commit adds fake.mjs, the test-config runner, exiting suiteExitCode. Its
// task record and full suite are at that HEAD. Then origin/main moves and the human rebases the unit branch onto it.
function rebasedPublishableUnit(suiteExitCode) {
  const unit = publishableUnit({ approval: "none" });
  const { repo, branch } = unit;
  const oldBase = readUnitRecord(repo).baseSha;
  writeFileSync(join(repo.dir, "fake.mjs"), `process.exit(${suiteExitCode});\n`);
  git(repo, "add", "fake.mjs");
  git(repo, "commit", "-q", "-m", "feat: add the test runner");
  const oldHead = git(repo, "rev-parse", "HEAD");
  changeUnit(repo, { commits: git(repo, "rev-list", "--reverse", `${oldBase}..HEAD`).split("\n"), tasks: [taskRecord(oldHead)] });
  const newHead = rebaseOntoMovedMain(repo, oldBase, branch);
  return { repo, branch, oldHead, newHead };
}

describe("rebase-publish-end-to-end", () => {
  test("rebased-unit-publishes-after-unit-status", () => {
    const unit = rebasedPublishableUnit(0);
    const { repo, branch, oldHead, newHead } = unit;
    assert.notEqual(newHead, oldHead, "the rebase moved HEAD");
    approvedThroughTap(repo);
    assert.match(refused(unit), /commits not in the unit record/, "without pb unit status, pb publish refuses: the rebased commits are not in the unit record");

    const status = pb(repo, "unit", "status");
    const { gh, result } = publishUnit(unit);

    assert.equal(status.code, 0, `pb unit status reconciles: ${status.stderr}${status.stdout}`);
    assert.equal(result.code, 0, `pb publish succeeds, stdout ${result.stdout}, stderr ${result.stderr}`);
    assert.equal(gh.prCreates().length, 1, "a PR was opened on the gh shim");
    assert.equal(remoteRef(repo, `refs/heads/${branch}`), newHead, "the pushed SHA is the new HEAD");
  });

  test("publish-refuses-after-failed-rebase-suite", () => {
    const unit = rebasedPublishableUnit(1);
    const { repo, newHead } = unit;
    approvedThroughTap(repo);
    const status = pb(repo, "unit", "status");
    assert.equal(status.code, REFUSED, `pb unit status refuses on the failing suite: ${status.stderr}${status.stdout}`);
    assert.equal(readUnitRecord(repo).rebaseSuite.passed, false, "the failed rebase suite is recorded");

    const stderr = refused(unit);

    assert.match(stderr, new RegExp(`full suite failed at HEAD ${newHead.slice(0, 7)} after the rebase`), "pb publish names the failed suite at the new HEAD after the rebase");
  });
});

// Scenario: unticked-plan-box-blocks-publish. A unit with an unticked [HUMAN] box is not done.
describe("unticked-plan-box-blocks-publish", () => {
  test("pb-publish-refuses-unticked-human-box", () => {
    const unit = publishableUnit({ tasks: [{ title: "Task 1: Fix the export" }] });
    const humanBox = "Task 2: [HUMAN] Check the fix by hand";
    const plan = `# Plan\n\n## Phase one\n\n#### PR: Export\n\n- [x] **Task 1: Fix the export**\n- [ ] **${humanBox}**\n`;
    withPlan(unit.repo, plan);

    const { gh, result } = publishUnit(unit);

    assert.equal(result.code, REFUSED, `pb publish refuses with exit 1, stdout ${result.stdout}, stderr ${result.stderr}`);
    assert.ok(`${result.stderr}${result.stdout}`.includes(humanBox), `the output names the unticked box, got ${result.stderr}`);
    assert.deepEqual(gh.prCreates(), [], "gh pr create was not called");
    assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), null, "nothing was pushed to the remote");
    assert.equal(readFileSync(planFile(unit.repo), "utf8"), plan, "no PR: line is written");
  });
});

// Scenario: unit-end-removes-worktree. Titles are the test case ids.
describe("unit-end-removes-worktree", () => {
  test("clean-worktree-removed-after-publish", () => {
    const unit = publishableUnit({});
    const worktree = readUnitRecord(unit.repo).worktree;
    assert.equal(worktree, unit.repo.dir, "pb publish runs in the worktree pb unit open made");
    assert.ok(existsSync(worktree), "the unit's worktree exists before publish");

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    assert.equal(existsSync(worktree), false, "the clean worktree folder is gone after the unit ended");
    const listed = git({ dir: unit.repo.rootDir }, "worktree", "list", "--porcelain").split("\n");
    assert.equal(listed.includes(`worktree ${worktree}`), false, "git no longer lists the worktree");
  });
});

// Scenario publish-from-worktree: pb publish works when the unit branch is checked out only in its worktree.
test("publish-succeeds-root-on-main", () => {
  const unit = publishableUnit({});
  const worktree = readUnitRecord(unit.repo).worktree;
  const root = { dir: unit.repo.rootDir };
  assert.equal(git(root, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main");
  assert.equal(worktree, unit.repo.dir, "the unit branch is checked out in the worktree pb unit open made");

  const { gh, result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), unit.head, "the unit branch was pushed to the remote at HEAD");
  assert.equal(gh.prCreates().length, 1, "gh pr create was called once");
});

test("publish-removes-worktree-keeps-reports", () => {
  const unit = publishableUnit({});
  const worktree = readUnitRecord(unit.repo).worktree;
  const rootReports = join(unit.repo.rootDir, ".pairingbuddy", "reports", "runs");
  assert.ok(existsSync(worktree), "the unit's worktree exists before publish");

  const { result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  assert.equal(existsSync(worktree), false, "pb publish removed the unit's worktree");
  assert.ok(existsSync(rootReports), "the root's .pairingbuddy/reports/runs is still there");
  assert.ok(readdirSync(rootReports).length > 0, "the ended run's report is in the root's .pairingbuddy/ after the worktree is gone");
});

test("publish-leaves-root-on-main", () => {
  const unit = publishableUnit({});
  const root = { dir: unit.repo.rootDir };
  const rootHeadBefore = git(root, "rev-parse", "HEAD");

  const { result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  assert.equal(git(root, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is still on main after publish");
  assert.equal(git(root, "rev-parse", "HEAD"), rootHeadBefore, "the root checkout's HEAD did not move");
  assert.doesNotMatch(git(root, "worktree", "list", "--porcelain"), new RegExp(`branch refs/heads/${unit.branch}$`, "m"), "the unit branch is not checked out anywhere after publish");
});

// Scenario pb-publish-from-unit-worktree: with the root on main, pb publish reports the PR, pushes the unit tip and writes the PR: line.
test("publish-root-on-main-publishes", () => {
  const unit = publishableUnit({});
  withPlan(unit.repo);
  const root = { dir: unit.repo.rootDir };
  assert.equal(git(root, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main");
  assert.equal(readUnitRecord(unit.repo).worktree, unit.repo.dir, "the unit branch is checked out only in the worktree pb unit open made");

  const { result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  const printed = JSON.parse(result.stdout);
  assert.equal(printed.result, "published", "pb publish reports result published");
  assert.equal(printed.url, FAKE_PR_URL, "the result carries the PR url");
  assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), unit.head, "the unit branch tip was pushed to the remote");
  assert.match(readFileSync(planFile(unit.repo), "utf8"), prLinePattern(unit.branch), "the PR: line is written into the plan");
});

// Scenario pb-publish-from-unit-worktree: the commits to publish are counted from the unit branch tip, not the root's HEAD (main).
test("publish-counts-unit-commits-from-unit-branch", () => {
  const unit = publishableUnit({});
  const root = { dir: unit.repo.rootDir };
  const { baseSha } = readUnitRecord(unit.repo);
  assert.equal(git(root, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main");
  assert.equal(git(root, "rev-list", `${baseSha}..HEAD`), "", "the root's HEAD has no commits past the unit's base");
  assert.notEqual(git(root, "rev-list", `${baseSha}..${unit.branch}`), "", "the unit branch has commits past its base");

  const { gh, result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  assert.doesNotMatch(result.stdout, /nothing to publish/, "the unit with commits is not treated as having nothing to publish");
  assert.equal(JSON.parse(result.stdout).result, "published", "pb publish reports result published");
  assert.equal(gh.prCreates().length, 1, "gh pr create was called once for the unit's commits");
});

// Scenario pb-publish-from-unit-worktree: after a successful pb publish the unit's worktree is removed, its files closed and the publish run ended.
test("publish-removes-worktree-and-closes-unit", () => {
  const unit = publishableUnit({});
  const runId = "publish-run-closes";
  changeLedger(unit.repo, () => ({ runId }));
  const worktree = readUnitRecord(unit.repo).worktree;
  const root = { dir: unit.repo.rootDir };
  assert.equal(git(root, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main");
  assert.ok(existsSync(worktree), "the unit's worktree exists before publish");

  const { result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).result, "published", "pb publish reports result published");
  assert.equal(existsSync(worktree), false, "the unit's worktree folder is removed");
  assert.equal(git(root, "worktree", "list", "--porcelain").split("\n").includes(`worktree ${worktree}`), false, "git no longer lists the worktree");
  assert.equal(existsSync(join(worktree, ".pairingbuddy", "run", "unit.json")), false, "the unit file is closed");
  for (const name of RUN_FILES) assert.equal(existsSync(runFile(unit.repo, name)), false, `${name} is closed`);
  const kept = join(unit.repo.rootDir, ".pairingbuddy", "reports", "runs", runId);
  assert.ok(Number.isFinite(Date.parse(JSON.parse(readFileSync(join(kept, "kept.json"), "utf8")).endedAt)), "the publish run is ended and its report kept in the root");
});

// Scenario pb-publish-from-unit-worktree: head, current branch and dirty files are read from the unit's worktree, so the approved head matches.
test("publish-head-and-current-branch-facts-from-worktree", () => {
  const unit = publishableUnit({});
  const root = { dir: unit.repo.rootDir };
  writeFileSync(join(unit.repo.rootDir, "root-only-scratch.txt"), "not the unit's work\n");
  assert.equal(git(root, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main, not the unit branch");
  assert.notEqual(git(root, "rev-parse", "HEAD"), unit.head, "the root's HEAD is not the unit's approved head");
  assert.equal(git({ dir: unit.repo.dir }, "rev-parse", "HEAD"), unit.head, "the worktree's HEAD is the approved head");

  const { gh, result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  assert.doesNotMatch(`${result.stderr}${result.stdout}`, /checked-out branch|but HEAD is|uncommitted files/, "no branch, head or dirty-tree refusal");
  assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), unit.head, "the push carries the approved head");
  assert.equal(gh.prCreates().length, 1, "gh pr create was called once");
});

// Scenario pb-publish-from-unit-worktree: a worktree that turns dirty after the checks is kept, with a warning naming it, and the publish still finishes.
test("publish-dirty-worktree-keeps-worktree-with-warning", () => {
  const unit = publishableUnit({});
  const runId = "publish-run-dirty-worktree";
  changeLedger(unit.repo, () => ({ runId }));
  const worktree = readUnitRecord(unit.repo).worktree;
  const root = { dir: unit.repo.rootDir };
  installPrePushHook(unit.repo, `echo "left behind" > "${join(worktree, "left-behind.txt")}"`);

  const { result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
  const printed = JSON.parse(result.stdout);
  assert.equal(printed.result, "published", "pb publish still reports result published");
  assert.ok(existsSync(join(worktree, "left-behind.txt")), "the dirty file is still there");
  assert.ok(existsSync(worktree), "the dirty worktree folder is kept");
  assert.ok(git(root, "worktree", "list", "--porcelain").split("\n").includes(`worktree ${worktree}`), "git still lists the worktree");
  assert.equal(printed.warnings.length, 1, "pb publish warns once about the kept worktree");
  assert.ok(printed.warnings[0].includes(worktree), "the warning names the worktree path");
  assert.match(printed.warnings[0], /dirty|uncommitted/, "the warning says why the worktree was kept");
  assert.equal(existsSync(join(worktree, ".pairingbuddy", "run", "unit.json")), false, "the unit file is still closed");
  assert.ok(existsSync(join(unit.repo.rootDir, ".pairingbuddy", "reports", "runs", runId, "kept.json")), "the publish run's report is kept in the root");
});
