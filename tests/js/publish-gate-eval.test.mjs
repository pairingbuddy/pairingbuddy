// G:publish, the continue-class gate at the end of a publish unit: what pb gate eval decides and shows, driven through
// the real CLI in a temp git repo. How the human's answer is recorded and bound lives in publish-gate-answers.test.mjs.
// The setup is publishRepo in publish-fixture.mjs: a unit with commits, the draft the tap would have filed, and a
// ledger whose pr-draft stage is done, with the policy recorded by the gate hook.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { isGateQuestionCall } from "../../shared-node/gates.mjs";
import { changeIdOf } from "../../shared-node/approval-carry.mjs";
import { loadStages } from "../../shared-node/stages.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { pb, ROOT } from "./cli-repo-fixture.mjs";
import {
  BAD_TITLE, CLEAN_BODY, CLEAN_TITLE, COORDINATION, DRAFT_KEY, GATE, HYPE_BODY, REFUSED,
  commitMore, evalGate, git, gitConfigPath, lintOf, publishRepo, unitFile,
} from "./publish-fixture.mjs";
import { changeUnit, taskRecord } from "./publishable-unit-fixture.mjs";
import { sha256 } from "./tap-fixture.mjs";

const LENS_REASON = /no lens record yet/;
// A safety-net lens record is a unit task's lenses["safety-net"] in run/unit.json, and any non-empty object stands for
// it. Nothing writes real lens records yet; when the task that does lands, seed this from its writer instead.
const LENS_RECORD = { "safety-net": { lenses: ["correctness"], status: "done" } };

// Seeds one finished task, as pb task end records it at the unit's last commit, carrying the safety-net lens record.
function seedTaskLensRecord(repo, recorded) {
  changeUnit(repo, { tasks: [taskRecord(recorded.at(-1), { lenses: LENS_RECORD })] });
}

const ledgerPathOf = (runDir) => join(runDir, "task", "ledger.json");

describe("publish-gate-contract", () => {
  test("stages.json gives the pr-draft node the gate G:publish with class continue, and the contract loads", () => {
    const contract = loadStages(ROOT);

    const type = Object.values(contract.taskTypes).find((graph) => graph.nodes.some((node) => node.name === "pr-draft"));

    assert.ok(type, "some task type has a pr-draft node");
    assert.equal(type.nodes.find((node) => node.name === "pr-draft").gate, GATE);
    assert.equal(type.gates[GATE].class, "continue");
  });

  test("G:publish is due when pr-draft is done and has no record", () => {
    const { repo } = publishRepo();

    const asked = evalGate(repo);

    assert.equal(asked.gate, GATE);
    assert.equal(asked.result, "needs-human");
  });

  test("G:publish is not due while pr-draft is running", () => {
    const { repo } = publishRepo({ stageStatus: "active" });

    const early = pb(repo, "gate", "eval");

    assert.equal(early.code, REFUSED, "no gate is due while pr-draft runs");
    assert.match(early.stderr, /no gate is due/);
  });

  test("a unit with no commits past baseSha has no G:publish and skips publish (D19)", () => {
    const { repo } = publishRepo({ commits: 0 });
    assert.equal(git(repo, "rev-parse", "HEAD"), JSON.parse(readFileSync(unitFile(repo), "utf8")).baseSha, "HEAD is the unit's baseSha");

    const result = pb(repo, "gate", "eval");

    assert.equal(result.code, 0, `skipping is a normal outcome, not a failure: ${result.stderr}`);
    const output = JSON.parse(result.stdout);
    assert.equal(output.result, "skip");
    assert.match(output.reason, /no commits/);
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false);
    assert.equal(repo.ledger().needsHuman, null);
  });
});

describe("publish-gate-shown", () => {
  test("the result carries the draft artifact's title, the body from run/pr-body.md, the lint ok and failures, and the coordination text apart from the body", () => {
    const { repo, lint } = publishRepo({ title: BAD_TITLE });

    const { shown } = evalGate(repo);

    assert.equal(shown.title, BAD_TITLE);
    assert.equal(shown.body, CLEAN_BODY);
    assert.equal(shown.lint.ok, false);
    assert.ok(shown.lint.failures.some(({ rule }) => rule === "title-form"), "the lint failures are shown");
    assert.deepEqual(shown.lint.failures, lint.failures);
    assert.equal(shown.coordination, COORDINATION);
    assert.ok(!shown.body.includes(COORDINATION), "the coordination text is not part of the body");
  });

  test("a null coordination is shown as no comment", () => {
    const { repo } = publishRepo({ coordination: null });

    const { shown } = evalGate(repo);

    assert.equal(shown.coordination, "no comment");
  });

  test("the result carries the unit's commits, the base branch and the current HEAD SHA", () => {
    const { repo, recorded } = publishRepo({ commits: 2 });

    const { shown } = evalGate(repo);

    assert.deepEqual(shown.commits.map(({ sha, subject, inUnit }) => ({ sha, subject, inUnit })), [
      { sha: recorded[0], subject: "feat: add export 1", inUnit: true },
      { sha: recorded[1], subject: "feat: add export 2", inUnit: true },
    ]);
    assert.equal(shown.base, "main");
    assert.equal(shown.headSha, git(repo, "rev-parse", "HEAD"));
  });

  test("the result carries the full-suite test command from test-config.json", () => {
    const { repo } = publishRepo();
    const config = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8"));

    const { shown } = evalGate(repo);

    assert.equal(shown.testCommand, config.runners[config.default_runner].command);
  });

  test("the G:publish question is the one the ledger stores, so the tap matches it", () => {
    const { repo } = publishRepo();

    const { question } = evalGate(repo);

    assert.deepEqual(repo.ledger().needsHuman.question, question);
    assert.equal(isGateQuestionCall(repo.ledger().needsHuman.question, [question]), true);
  });

  test("the question opens with the title it shows, and asks to open it", () => {
    const { repo } = publishRepo();

    const { question, shown } = evalGate(repo);

    assert.match(question.question, new RegExp(`^Pull request: ${shown.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n`));
    assert.match(question.question, /\nOpen it\?$/);
  });

  test("the drafter's notes field reaches the question as a note that is not posted", () => {
    const { repo } = publishRepo({ drafterNotes: "Facts come from the run record." });

    const { question } = evalGate(repo);

    assert.ok(question.question.split("\n").includes("Note from the drafter, not posted: Facts come from the run record."), question.question);
  });

  test("the question the human answers shows the exact comment pb would post as them", () => {
    const { repo } = publishRepo();

    const { question } = evalGate(repo);

    assert.ok(question.question.split("\n").includes(`Will be posted as you when you publish: ${COORDINATION}`), question.question);
  });

  test("on a pull request the unit record marks commented, the question says the comment is not posted", () => {
    const { repo } = publishRepo();
    changeUnit(repo, { pr: { url: "https://github.com/acme/app/pull/7", commented: true } });

    const { question } = evalGate(repo);

    assert.ok(question.question.split("\n").includes(`Not posted, since pb posts no comment on this pull request: ${COORDINATION}`), question.question);
  });

  test("the question names the absolute pr-body.md that holds the exact body it shows", () => {
    const { repo } = publishRepo();

    const { question, shown } = evalGate(repo);

    const named = question.question.match(/^Full description: (.+)$/m)?.[1];
    assert.ok(named !== undefined && isAbsolute(named), question.question);
    assert.equal(readFileSync(named, "utf8"), shown.body);
  });

  test("the question offers exactly publish, keep local and redo", () => {
    const { repo } = publishRepo();

    const { question } = evalGate(repo);

    assert.deepEqual(question.options.map(({ label }) => label), ["publish", "keep local", "redo"]);
    assert.equal(question.multiSelect, false);
  });

  test("gate eval stores the shown HEAD, base and target on needsHuman", () => {
    const { repo } = publishRepo();

    const asked = evalGate(repo);

    assert.deepEqual(repo.ledger().needsHuman.shown, { headSha: git(repo, "rev-parse", "HEAD"), changeId: changeIdOf(repo.dir, "refs/remotes/origin/main"), base: "main", target: "main" });
    assert.match(repo.ledger().needsHuman.shown.changeId, /^[0-9a-f]{40}$/, "the unit's change is bound as its patch id");
    assert.equal(asked.shown.headSha, repo.ledger().needsHuman.shown.headSha);
  });
});

describe("publish-unlisted-commits", () => {
  // publishRepo seeds unit.commits (see there for why), then one commit is made by hand and so is not in the record.
  test("a hand-made commit on the unit branch appears flagged as not in the unit record, and recorded commits are not flagged", () => {
    const { repo, recorded } = publishRepo({ commits: 2 });
    commitMore(repo, "hand-made");
    const handMade = git(repo, "rev-parse", "HEAD");

    const { shown } = evalGate(repo);

    assert.deepEqual(shown.commits.map(({ sha, inUnit }) => ({ sha, inUnit })), [
      { sha: recorded[0], inUnit: true },
      { sha: recorded[1], inUnit: true },
      { sha: handMade, inUnit: false },
    ]);
  });
});

describe("publish-lint", () => {
  for (const mode of ["auto", "default", "acceptEdits", "bypassPermissions"]) {
    test(`ok false in pr-lint.json gives needs-human naming the lint failure under ${mode}`, () => {
      const { repo } = publishRepo({ title: BAD_TITLE, mode });

      const asked = evalGate(repo);

      assert.equal(asked.result, "needs-human");
      assert.equal(asked.gate, GATE);
      assert.match(asked.reason, /lint/i, "the reason names the lint");
      assert.match(asked.reason, /title-form/, "the reason names the failing rule");
    });
  }

  test("with no run/pr-lint.json the gate asks and says the lint has not run", () => {
    const { repo, runDir } = publishRepo({ mode: "auto" });
    rmSync(join(runDir, "pr-lint.json"));

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.match(asked.reason, /lint.*not.*run/i);
    assert.equal(asked.shown.lint.ok, false);
  });

  test("an edit that breaks a lint rule leaves the gate asking with the new failures shown", () => {
    const { repo, runDir } = publishRepo();
    writeFileSync(join(runDir, "pr-body.md"), HYPE_BODY);
    assert.equal(pb(repo, "pr", "lint").code, 0);

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.shown.lint.ok, false);
    assert.ok(asked.shown.lint.failures.some(({ rule }) => rule === "hype"), "the new hype failure is shown");
    assert.equal(asked.shown.body, HYPE_BODY);
  });

  test("a pr-lint.json whose bodyHash differs from the current body is stale, not the lint result", () => {
    const { repo, runDir } = publishRepo({ mode: "auto" });
    writeFileSync(join(runDir, "pr-body.md"), `${CLEAN_BODY}\nEdited after the lint ran.\n`);
    assert.equal(lintOf(runDir).ok, true, "the lint on disk still says ok");
    assert.notEqual(lintOf(runDir).bodyHash, sha256(readFileSync(join(runDir, "pr-body.md"), "utf8")), "it was made for another body");

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.shown.lint.ok, false, "a lint for another body shows as not ok");
    assert.match(asked.reason, /stale/);
  });
});

describe("publish-auto-mode", () => {
  test("under auto with a passing lint, gate eval returns needs-human with the reason no lens record yet", () => {
    const { repo, lint } = publishRepo({ mode: "auto" });
    assert.equal(lint.ok, true);

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.gate, GATE);
    assert.match(asked.reason, LENS_REASON);
    assert.equal(repo.ledger().needsHuman?.gate, GATE);
  });

  test("no G:publish record is written under auto: the gate asks and records nothing", () => {
    const { repo } = publishRepo({ mode: "auto" });

    evalGate(repo);

    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false);
    assert.equal(repo.ledger().needsHuman.gate, GATE);
  });
});

describe("publish-gate-refusals", () => {
  test("G:publish due with run/unit.json missing refuses, naming the file", () => {
    const { repo } = publishRepo();
    rmSync(unitFile(repo));

    const refused = pb(repo, "gate", "eval");

    assert.equal(refused.code, REFUSED);
    assert.match(refused.stderr, /run\/unit\.json/);
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false);
  });

  test("G:publish due with the current draft artifact missing refuses, naming the pb_key", () => {
    const { repo, runDir } = publishRepo();
    rmSync(join(runDir, "task", "artifacts", `${DRAFT_KEY}.json`));

    const refused = pb(repo, "gate", "eval");

    assert.equal(refused.code, REFUSED);
    assert.ok(refused.stderr.includes(DRAFT_KEY), `the refusal names the pb_key: ${refused.stderr}`);
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false);
  });

  test("a recorded stop gives its own reason at G:publish", () => {
    const { repo, runDir } = publishRepo();
    // The stop is patched into the ledger: the only way to record one is to answer stop at a gate, and G:publish has
    // no stop option. seq has to advance by one, as every ledger write does.
    updateLedger(ledgerPathOf(runDir), (ledger) => ({ ...ledger, stop: { code: "HUMAN_STOPPED", reason: "the human answered stop earlier", seq: ledger.seq + 1 } }));

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.gate, GATE);
    assert.match(asked.reason, /the run stopped: the human answered stop earlier/);
  });

  test("a changed config hash stops the evaluation itself", () => {
    const { repo } = publishRepo();
    const configPath = join(repo.dir, ".pairingbuddy", "test-config.json");
    writeFileSync(configPath, `${readFileSync(configPath, "utf8")}\n`);

    const refused = pb(repo, "gate", "eval");

    assert.equal(refused.code, REFUSED);
    assert.match(refused.stderr, /config hash changed/);
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false);
  });

  test("a missing pr-body.md at gate eval is a refusal that leaves needsHuman unset", () => {
    const { repo, runDir } = publishRepo();
    rmSync(join(runDir, "pr-body.md"));

    const refused = pb(repo, "gate", "eval");

    assert.equal(refused.code, REFUSED);
    assert.match(refused.stderr, /run\/pr-body\.md/);
    assert.doesNotMatch(refused.stderr, /unexpected failure/);
    assert.equal(repo.ledger().needsHuman, null);
  });

  test("a test-config with no default runner is a refusal, not a crash", () => {
    const { repo, runDir } = publishRepo();
    const path = join(repo.dir, ".pairingbuddy", "test-config.json");
    const config = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...config, default_runner: "nope" }));
    updateLedger(ledgerPathOf(runDir), (ledger) => ({ ...ledger, configHash: sha256(readFileSync(path, "utf8")) }));

    const refused = pb(repo, "gate", "eval");

    assert.equal(refused.code, REFUSED);
    assert.match(refused.stderr, /default runner/);
    assert.doesNotMatch(refused.stderr, /unexpected failure/);
  });

  test("a baseSha git no longer knows makes pb pr lint refuse with git's words, not a raw error", () => {
    const { repo } = publishRepo();
    const unitPath = unitFile(repo);
    writeFileSync(unitPath, JSON.stringify({ ...JSON.parse(readFileSync(unitPath, "utf8")), baseSha: "0".repeat(40) }));

    const refused = pb(repo, "pr", "lint");

    assert.equal(refused.code, REFUSED);
    assert.match(refused.stderr, /git diff --numstat/);
    assert.doesNotMatch(refused.stderr, /unexpected failure/);
  });
});

// Scenario: auto-publish-lint-safeguard
test("auto-policy-failed-lint-asks-human", () => {
  const { repo, recorded } = publishRepo({ title: BAD_TITLE, mode: "auto" });
  seedTaskLensRecord(repo, recorded);

  const asked = evalGate(repo);

  assert.equal(asked.result, "needs-human");
  assert.equal(asked.gate, GATE);
  assert.match(asked.reason, /lint/i, "the reason names the lint");
  assert.match(asked.reason, /title-form/, "the reason names the failing rule");
  assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false, "no auto-pass is recorded");
});

describe("auto-publish-lens-source", () => {
  test("auto-no-lens-record-still-asks", () => {
    const noTasks = publishRepo({ mode: "auto" });
    changeUnit(noTasks.repo, { tasks: [] });
    const partial = publishRepo({ mode: "auto", commits: 2 });
    changeUnit(partial.repo, { tasks: [taskRecord(partial.recorded[0], { lenses: LENS_RECORD }), taskRecord(partial.recorded[1])] });

    const askedNoTasks = evalGate(noTasks.repo);
    const askedPartial = evalGate(partial.repo);

    for (const [name, asked, repo] of [["no task records", askedNoTasks, noTasks.repo], ["one of two tasks lacks a lens record", askedPartial, partial.repo]]) {
      assert.equal(asked.result, "needs-human", `${name}: the human is asked`);
      assert.equal(asked.gate, GATE);
      assert.match(asked.reason, LENS_REASON, `${name}: the reason names the missing lens record`);
      assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false, `${name}: no auto-pass is recorded`);
    }
  });
  test("auto-ledger-lens-record-alone-does-not-count", () => {
    const { repo, runDir } = publishRepo({ mode: "auto" });
    updateLedger(ledgerPathOf(runDir), (ledger) => ({ ...ledger, lenses: LENS_RECORD }));

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.gate, GATE);
    assert.match(asked.reason, LENS_REASON, "the publish run ledger's own lens record does not count");
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false, "no auto-pass is recorded");
  });
});

describe("auto-publish-gate-pass", () => {
  test("auto-passes-with-binding-when-all-tasks-have-lens-and-lint-passes", () => {
    const { repo, runDir, recorded, lint } = publishRepo({ mode: "auto", coordination: null });
    assert.equal(lint.ok, true);
    seedTaskLensRecord(repo, recorded);

    const passed = evalGate(repo);

    assert.equal(passed.result, "auto-pass");
    assert.equal(passed.gate, GATE);
    const record = repo.ledger().gates[GATE];
    assert.equal(record.source, "auto");
    assert.equal(record.answer, "approve");
    assert.equal(record.headSha, git(repo, "rev-parse", "HEAD"));
    assert.equal(record.base, "main");
    assert.equal(record.target, "main");
    assert.equal(record.bodyHash, sha256(readFileSync(join(runDir, "pr-body.md"), "utf8")));
    assert.equal(record.titleHash, sha256(CLEAN_TITLE));
    assert.deepEqual(record.labels, []);
    assert.equal(record.coordinationHash, null);
    assert.equal(Object.hasOwn(record, "lintOk"), false, "no failed-lint marker rides on an auto pass");
    assert.equal(repo.ledger().needsHuman, null);
  });
  test("a comment to post does not stall auto: G:publish passes by itself, and pb publish holds the comment back for the human", () => {
    const { repo, recorded } = publishRepo({ mode: "auto" });
    seedTaskLensRecord(repo, recorded);

    const passed = evalGate(repo);

    assert.equal(passed.result, "auto-pass");
    assert.equal(repo.ledger().gates[GATE].source, "auto");
  });

  test("open questions on the unit make G:publish ask under auto, with every question shown", () => {
    const { repo, recorded } = publishRepo({ mode: "auto" });
    seedTaskLensRecord(repo, recorded);
    const questions = [
      { gate: "G:task-end", task: "Task 1: one", step: "a reviewer", ambiguity: "Should drafts open outside auto?" },
      { gate: "G:scenarios", task: "Task 2: two", step: "listing scenarios", ambiguity: "Is the retry path in scope?" },
    ];
    changeUnit(repo, { questions });

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.reason, "questions for you are open: 2");
    assert.deepEqual(repo.ledger().needsHuman.doubts, questions.map(({ step, ambiguity, task }) => ({ step, ambiguity, task })));
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false, "no auto-pass is recorded");
  });

  // Rework cap: the follow-up's review left open notes, so the unit goes to the human at G:publish with each one listed.
  test("open notes on the unit make G:publish ask under auto, with every note listed", () => {
    const { repo, recorded } = publishRepo({ mode: "auto" });
    seedTaskLensRecord(repo, recorded);
    const openNotes = [
      { gate: "G:task-end", task: "Rework 2 in T1: keep the branch", note: "the warning names the wrong file (hooks/plan-record.mjs:40)" },
      { gate: "G:task-end", task: "Rework 2 in T1: keep the branch", note: "a test reads file modes (tests/js/guard.test.mjs:12)" },
    ];
    changeUnit(repo, { openNotes });

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.reason, "the unit's follow-up rework left open notes: 2");
    assert.match(asked.question.question, /Open note \(Rework 2 in T1: keep the branch\): the warning names the wrong file \(hooks\/plan-record\.mjs:40\)/);
    assert.match(asked.question.question, /Open note \(Rework 2 in T1: keep the branch\): a test reads file modes/);
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false, "no auto-pass is recorded");
  });

  // pb never reviewed a task the human recorded with pb human task done, so the auto policy hands G:publish to the human
  test("publish-gate-asks-when-a-task-was-done-by-hand", () => {
    const { repo, recorded } = publishRepo({ mode: "auto" });
    seedTaskLensRecord(repo, recorded);
    const plan = ["# Plan", "", "## Tasks", "", "### Tracer 1: Skeleton", "", "#### PR: Totals", "", "- [x] **Task 1: Add totals**", "- [x] **Task 2: Add discounts**", "  Done by hand: accepted", ""].join("\n");
    mkdirSync(join(repo.dir, "docs"), { recursive: true });
    writeFileSync(join(repo.dir, "docs", "plan.md"), plan);
    changeUnit(repo, { plan: "docs/plan.md", unit: "Totals" });

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.reason, "these tasks were done by hand and pb never reviewed them: Task 2: Add discounts");
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false, "no auto-pass is recorded");
  });

  // A config change the session proposed held nothing up while the run built; publishing is where it waits for the human.
  test("publish-gate-asks-while-a-config-proposal-waits-on-the-human", () => {
    const { repo, recorded } = publishRepo({ mode: "auto" });
    seedTaskLensRecord(repo, recorded);
    const apply = "!.pairingbuddy/bin/pb human config apply 4";
    const proposal = { n: 4, file: "test-config.json", key: "lint_commands", old: [], new: ["npm run lint"], reason: "r", status: "pending", lines: { apply, refuse: "!.pairingbuddy/bin/pb human config refuse 4" } };
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "config-proposals.json"), JSON.stringify({ proposals: [proposal] }));

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.reason, `a config change waits for your answer: the lint_commands change in test-config.json (apply: ${apply}; refuse: !.pairingbuddy/bin/pb human config refuse 4)`);
    assert.ok(repo.ledger().needsHuman.question.question.includes(apply), repo.ledger().needsHuman.question.question);
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false, "no auto-pass is recorded");
  });

  test("publish-gate-asks-when-a-base-merge-was-resolved-by-hand", () => {
    const { repo, recorded } = publishRepo({ mode: "auto" });
    seedTaskLensRecord(repo, recorded);
    const resolved = Array.from({ length: 10 }, (_, i) => `file-${i + 1}.mjs`);
    changeUnit(repo, { baseMerges: [{ sha: recorded[0], resolved }] });

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.reason, "files resolved by hand in a merge of the base, which pb never reviewed: file-1.mjs, file-2.mjs, file-3.mjs, file-4.mjs, file-5.mjs, file-6.mjs, file-7.mjs, file-8.mjs and 2 more");
  });

  // A task with no title (a /code task whose text starts on a blank line) leaves a question's task empty: G:publish still
  // asks it, without the task, rather than writing a ledger pb refuses.
  test("publish-gate-asks-a-question-with-no-task-title", () => {
    const { repo, recorded } = publishRepo({ mode: "auto" });
    seedTaskLensRecord(repo, recorded);
    changeUnit(repo, { questions: [{ gate: "G:task-end", task: "", step: "a reviewer", ambiguity: "Is the wider change intended?" }] });

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.deepEqual(repo.ledger().needsHuman.doubts, [{ step: "a reviewer", ambiguity: "Is the wider change intended?" }]);
  });

  test("an answered question is not asked again: G:publish lists it as handled and asks only the open one", () => {
    const { repo, recorded } = publishRepo({ mode: "auto" });
    seedTaskLensRecord(repo, recorded);
    const open = { gate: "G:task-end", task: "Task 2: two", step: "a reviewer", ambiguity: "Is the retry path in scope?" };
    const answered = { gate: "G:task-end", task: "Task 1: one", step: "a reviewer", ambiguity: "Should drafts open outside auto?", answer: "Yes, always.", answeredAt: "t", settled: "keep" };
    changeUnit(repo, { questions: [answered, open] });

    const asked = evalGate(repo);

    assert.equal(asked.reason, "questions for you are open: 1");
    assert.deepEqual(repo.ledger().needsHuman.doubts, [{ step: open.step, ambiguity: open.ambiguity, task: open.task }]);
    assert.match(asked.question.question, /Answered by you \(Task 1: one\): Should drafts open outside auto\? → Yes, always\./);
  });

  test("probably settled questions are one line at G:publish, not asked one by one", () => {
    const { repo, recorded } = publishRepo({ mode: "auto" });
    seedTaskLensRecord(repo, recorded);
    const open = { gate: "G:task-end", task: "Task 2: two", step: "a reviewer", ambiguity: "Is the retry path in scope?" };
    const settled = (ambiguity) => ({ gate: "G:task-end", task: "Task 1: one", step: "a reviewer", ambiguity, likelySettled: true });
    changeUnit(repo, { questions: [settled("Should drafts open outside auto?"), open, settled("Keep the old test?")] });

    const asked = evalGate(repo);

    assert.equal(asked.reason, "questions for you are open: 3", "they still hold the pull request until the human closes them");
    assert.deepEqual(repo.ledger().needsHuman.doubts, [{ step: open.step, ambiguity: open.ambiguity, task: open.task }]);
    assert.match(asked.question.question, /2 questions are probably settled: the tasks that raised them ended with the full suite passing\. Close them at once from \/pb-questions\./);
    assert.doesNotMatch(asked.question.question, /Keep the old test\?/);
  });

  test("auto-lint-rerun-failure-keeps-asking", () => {
    const { repo, runDir, recorded, lint } = publishRepo({ mode: "auto", coordination: null });
    assert.equal(lint.ok, true, "the lint on disk passed for the clean title");
    seedTaskLensRecord(repo, recorded);
    const draftPath = join(runDir, "task", "artifacts", `${DRAFT_KEY}.json`);
    writeFileSync(draftPath, JSON.stringify({ ...JSON.parse(readFileSync(draftPath, "utf8")), title: BAD_TITLE }));

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.gate, GATE);
    assert.match(asked.reason, /the PR lint failed/, "the reason says the lint re-run failed");
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false, "no auto-pass is recorded");
  });

  test("a voided approval under auto asks with the void reason, even with every lens record and a passing lint", () => {
    const { repo, recorded } = publishRepo({ mode: "auto", coordination: null });
    seedTaskLensRecord(repo, recorded);
    assert.equal(evalGate(repo).result, "auto-pass");
    const approval = repo.ledger().gates[GATE];
    commitMore(repo);
    const relint = pb(repo, "pr", "lint");
    assert.equal(relint.code, 0, `pb pr lint exits 0, stderr ${relint.stderr}`);

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(asked.gate, GATE);
    assert.match(asked.reason, /HEAD moved/, "the reason is the void reason, not an auto pass");
    assert.deepEqual(repo.ledger().voidedGates.map((voided) => voided.record), [approval], "the old record is kept as voided");
    assert.equal(Object.hasOwn(repo.ledger().gates, GATE), false, "no new G:publish record is written");
  });
});

describe("publish-gate-binding-target", () => {
  // test case id: publish-gate-binding-target-uses-stacked-base
  test("the G:publish binding target is unit.base for a stacked unit even when pr.base_branch is configured", () => {
    const { repo } = publishRepo();
    changeUnit(repo, {
      stackedOn: { unit: "Dependency", pr: "https://github.com/o/r/pull/1", branch: "feature/dependency" },
      base: "feature/dependency",
    });
    writeFileSync(gitConfigPath(repo), JSON.stringify({ pr: { base_branch: "develop" } }));

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human", `the gate asks the human, got ${JSON.stringify(asked)}`);
    const { shown } = repo.ledger().needsHuman;
    assert.equal(shown.base, "feature/dependency", "the shown base is the unit base");
    assert.equal(shown.target, "feature/dependency", "a stacked unit's PR goes to its base, not to pr.base_branch");
  });
});
