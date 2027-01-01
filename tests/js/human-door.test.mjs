// One door for the human: everything pb waits on them for is an item /pb-questions offers as plain choices with its
// summary, and picking one runs the pb human verb. pb's messages name the door, never a `!… pb human …` line, which stays
// on the record and in the report only. Live, 2026-12-22: "all those complicated pb human commands … should have a slash
// command equivalent. Otherwise … they'll think, WTF is it asking me to do?" The mod side is in mod/pb-questions.test.tsx.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { configBatch, directArgv, doorChoice, doorItems, humanArgv, shellSplit } from "../../shared-node/human-door.mjs";
import { handedLines, humanCommand, humanLine } from "../../shared-node/verbs.mjs";
import { withHumanWait } from "../../shared-node/human-wait.mjs";
import { parkedContext, queueHumanTask, readEntry } from "../../shared-node/parked.mjs";
import { parkedWait, replyWord } from "../../shared-node/parked-view.mjs";
import { env, makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";
import { execFileSync } from "./pb-in-process.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const outputOf = (result) => result.stderr + result.stdout;
const waitOf = (repo) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "human-wait.json"), "utf8"));

// Each kind of human action pb hands out, as pb names the verb, with the choice the door offers for it.
const FAMILY = [
  ["approve G:publish", "gate", "Approve"],
  ["config keep 2", "config", "Keep it"],
  ["config reverse 2", "config", "Reverse it"],
  ["base create --plan docs/plan.md", "base", "Create the base"],
  ["base update --plan docs/plan.md", "base", "Update the base"],
  ["base land --plan docs/plan.md", "base", "Land the base"],
  ["take-base", "base", "Take the base in"],
  ["task done 3 --plan docs/plan.md", "task", "I did task 3"],
  ["task skip 3 'pb does the branch work' --plan docs/plan.md", "task", "Skip task 3"],
  ["reopen --plan docs/plan.md", "task", "Reopen the unit"],
  ["cut-test t1 --reason 'flaky by design'", "cut-test", "Cut the test"],
  ["parked p-1 keep-local", "parked", "Keep local"],
  ["accept", "accept", "Accept"],
  ["adopt", "adopt", "Adopt the run"],
  ["adopt --force", "adopt", "Adopt the run anyway"],
  ["leak allow all", "leak", "Allow all"],
  ["leak refuse", "leak", "Refuse"],
  ["allow-folder add ../notes", "folder", "Allow the folder"],
];

describe("the one map from a human action to its choice and its verb", () => {
  for (const [verb, kind, label] of FAMILY) {
    test(`${verb} is offered as "${label}" and runs pb human ${verb}`, () => {
      const choice = doorChoice(shellSplit(verb));
      assert.equal(choice.kind, kind);
      assert.equal(choice.label, label);
      assert.deepEqual(choice.argv, shellSplit(verb));
    });
  }

  test("a quoted word comes back whole from the typed line", () => {
    assert.deepEqual(humanArgv("!.pairingbuddy/bin/pb human task skip 3 'it'\\''s held' --plan 'docs/my plan.md'"), ["task", "skip", "3", "it's held", "--plan", "docs/my plan.md"]);
    assert.equal(humanArgv("!.pairingbuddy/bin/pb test --full"), null);
  });

  test("what the human starts themselves runs from /pb-questions <words>", () => {
    assert.deepEqual(directArgv("done 3"), ["task", "done", "3"]);
    assert.deepEqual(directArgv("skip 3 the team does it"), ["task", "skip", "3", "the team does it"]);
    assert.deepEqual(directArgv("adopt"), ["adopt"]);
    assert.deepEqual(directArgv("allow ../notes"), ["allow-folder", "add", "../notes"]);
    assert.equal(directArgv("see all"), null);
  });
});

describe("pb's messages name the door, and keep the line for the record", () => {
  test("humanCommand says which choice to pick in /pb-questions, never the line", () => {
    const text = humanCommand("/repo", "base create --plan docs/plan.md");
    assert.equal(text, '"Create the base" in /pb-questions');
    assert.doesNotMatch(text, /pb human/);
    assert.deepEqual(handedLines.at(-1), { text, line: humanLine("/repo", "base create --plan docs/plan.md"), label: "Create the base", argv: ["base", "create", "--plan", "docs/plan.md"] });
  });

  test("a verb a hook names with no wait kept also says the words that run it straight away", () => {
    assert.equal(humanCommand("/repo", "accept"), '"Accept" in /pb-questions (or type /pb-questions accept)');
    assert.deepEqual(directArgv("accept"), ["accept"]);
    assert.deepEqual(directArgv("adopt --force"), ["adopt", "--force"]);
  });

  test("the views say to open /pb-questions for a wait on a human action, and to type any other line", () => {
    const refusal = { verb: "plan next", message: "m", lines: ["!x/pb human accept", "!x/pb test --full"], actions: [{ label: "Accept", argv: ["accept"] }], at: "2026-12-22T10:00:00.000Z" };
    const wait = withHumanWait({ seq: 1, stop: null, needsHuman: null }, { refusal }).needsHuman;
    assert.deepEqual(wait.options, ['Pick "Accept" in /pb-questions', "Type !x/pb test --full"]);
    assert.equal(wait.why, "answer what pb plan next asks in /pb-questions");
  });
});

describe("every waiting human action is an item of the door", () => {
  const proposal = { kind: "proposal", n: 1, file: "git-config.json", key: "pr.draft", old: false, new: true, reason: "drafts first", status: "applied", by: "pb", lines: {} };

  test("a config change, the run's gate and a kept refusal's actions, each with its summary and choices", () => {
    const ledger = { stop: null, needsHuman: { gate: "G:publish", reason: "the pull request is ready" } };
    const refusal = { verb: "plan next", message: "unit \"Cart\"'s next task is a human task", actions: [{ label: "I did task 3", argv: ["task", "done", "3", "--plan", "docs/plan.md"] }, { label: "Approve", argv: ["approve", "G:publish"] }] };

    const items = doorItems({ unit: { questions: [proposal] }, ledger, refusal });

    assert.deepEqual(items.map(({ kind, summary }) => [kind, summary]), [
      ["config", "pb changed the config: git-config.json › pr.draft: false → true. Why: drafts first"],
      ["gate", "G:publish: the pull request is ready"],
      ["task", "unit \"Cart\"'s next task is a human task"],
    ]);
    assert.deepEqual(items[0].choices.map(({ label, argv }) => [label, argv]), [["Keep it", ["config", "keep", "1"]], ["Reverse it", ["config", "reverse", "1"]]]);
    assert.deepEqual(items[1].typed, ["approve", "G:publish"]);
    assert.deepEqual(items[2].choices.map(({ argv }) => argv), [["task", "done", "3", "--plan", "docs/plan.md"]], "an action already offered is not offered twice");
  });

  test("a gate the human answered stop at is offered to approve after all", () => {
    const items = doorItems({ ledger: { stop: { reason: "the human answered stop at G:scenarios" }, needsHuman: null, gates: { "G:scenarios": { answer: "stop", source: "human" }, "G:type": { answer: "approve", source: "human" } } } });
    assert.deepEqual(items.map(({ kind, choices }) => [kind, choices[0].argv]), [["gate", ["approve", "G:scenarios"]]]);
  });

  test("a wait that is no gate's question is no approval", () => {
    assert.deepEqual(doorItems({ ledger: { stop: null, needsHuman: { gate: "G:task-end", wait: "go-on", reason: "r" } } }), []);
    assert.deepEqual(doorItems({ ledger: { stop: null, needsHuman: { gate: "human-line", reason: "r" } } }), []);
  });

  const planText = (human) => ["# Plan: Widgets", "", ...(human ? [] : ["Base branch: feature/widgets", ""]), "## Tasks", "", "### TB1: Add widget", "", ...(human ? ["- [ ] **Task 1: [HUMAN] Ask for access**", "", "  Ask the ops team.", ""] : []), "- [ ] **Task 2: Add widget**", "", "  Build it.", "", "  Type: config_change", ""].join("\n");

  // Creating the base is pb's own now (it holds only the trunk's commits); landing it is the one base step that waits.
  test("a base step pb waits on is kept with the verb it runs, and its message names the door", () => {
    const repo = makeRepo({ openTask: false, remote: true });
    const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: env(), encoding: "utf8" });
    writePlan(repo, ["# Plan: Widgets", "", "Base branch: feature/widgets", "", "## Tasks", "", "### TB1: Add widget", "", "PR: https://github.com/example/repo/pull/3", "", "- [x] **Task 2: Add widget**", "", "  Build it.", "", "  Type: config_change", ""].join("\n"));
    git(repo.dir, "push", "-q", "origin", "main:refs/heads/feature/widgets");
    const clone = join(repo.dir, "..", `${repo.dir.split("/").pop()}-door`);
    git(repo.dir, "clone", "-q", "-b", "feature/widgets", repo.remoteDir, clone);
    git(clone, "-c", "user.name=Other", "-c", "user.email=o@example.com", "commit", "-q", "--allow-empty", "-m", "widget");
    git(clone, "push", "-q", "origin", "feature/widgets");

    const next = pb(repo, "plan", "next", "docs/plan.md");

    assert.match(outputOf(next), /pb opens the pull request from feature\/widgets into main/);
    assert.match(outputOf(next), /"Land the base" in \/pb-questions/);
    assert.doesNotMatch(outputOf(next), /pb human/);
    const wait = waitOf(repo);
    assert.deepEqual(wait.actions, [{ label: "Land the base", argv: ["base", "land", "--plan", "docs/plan.md"] }]);
    assert.match(wait.lines[0], /pb(\.mjs)? human base land --plan docs\/plan\.md$/, "the raw line stays on the record");
  });

  test("a [HUMAN] task stop is kept with the verb that records it done", () => {
    const repo = makeRepo({ openTask: false, remote: true });
    const git = (...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" });
    appendFileSync(join(repo.dir, ".gitignore"), "docs/\n");
    git("add", ".gitignore");
    git("commit", "-q", "-m", "ignore docs");
    writePlan(repo, planText(true));

    const next = pb(repo, "plan", "next", "docs/plan.md");

    assert.notEqual(next.code, 0);
    assert.match(outputOf(next), /"I did task 1" in \/pb-questions/);
    assert.doesNotMatch(outputOf(next), /pb human/);
    assert.deepEqual(waitOf(repo).actions.map(({ argv }) => argv), [["task", "done", "1", "--plan", "docs/plan.md"]]);
  });
});

// Live: nine config changes, each a new runners.<id> entry, asked one by one with the same "Keep it". Two or more changes
// waiting are offered together too: all of them, and all of one kind (the same file and key path but its last part).
describe("config changes waiting together are offered together", () => {
  const change = (n, file, key) => ({ kind: "proposal", n, file, key, old: null, new: `v${n}`, reason: "r", status: "applied", by: "pb", lines: {} });
  const itemsOf = (...changes) => doorItems({ unit: { questions: changes } });

  test("each config item names its kind: the file and the key path but its last part", () => {
    const items = itemsOf(change(1, "test-config.json", "runners.web"), change(2, "git-config.json", "pr.draft"), change(3, "git-config.json", "branch_template"));
    assert.deepEqual(items.map(({ group }) => group), ["test-config.json › runners.*", "git-config.json › pr.*", "git-config.json › branch_template"]);
  });

  test("two or more waiting: Keep all, and Keep all of the kind the most share when it is not all of them", () => {
    const items = itemsOf(change(1, "test-config.json", "runners.web"), change(2, "git-config.json", "pr.draft"), change(3, "test-config.json", "runners.api"), change(4, "test-config.json", "runners.cli"));
    assert.deepEqual(configBatch(items), {
      all: { label: "Keep all 4", argv: ["config", "keep", "1", "2", "3", "4"] },
      kind: { label: "Keep all 3 of this kind", argv: ["config", "keep", "1", "3", "4"], group: "test-config.json › runners.*" },
    });
  });

  test("when every change is of one kind, Keep all alone; with one change, nothing to batch", () => {
    const same = itemsOf(...[1, 2, 3].map((n) => change(n, "test-config.json", `runners.m${n}`)));
    assert.deepEqual(configBatch(same), { all: { label: "Keep all 3", argv: ["config", "keep", "1", "2", "3"] }, kind: null });
    assert.equal(configBatch(itemsOf(change(1, "test-config.json", "runners.web"))), null);
    assert.equal(configBatch(itemsOf(change(1, "test-config.json", "runners.web"), change(2, "git-config.json", "pr.draft"))).kind, null, "no kind two share");
  });

  test("only config changes are batched: a gate or a kept refusal is a decision of its own", () => {
    const items = doorItems({ unit: { questions: [change(1, "test-config.json", "runners.web")] }, ledger: { stop: null, needsHuman: { gate: "G:publish", reason: "r" } }, refusal: { message: "m", actions: [{ argv: ["task", "done", "3"] }] } });
    assert.equal(configBatch(items), null);
  });
});

describe("a parked unit's human task is answered in /pb-questions", () => {
  test("its one choice is I did it, which records its first pending task done and ticks the box", () => {
    const repo = makeRepo({ openTask: false, remote: true });
    const plan = ["# Plan", "", "## Tasks", "", "### TB1: Access", "", "- [ ] **Task 1: [HUMAN] Ask for access**", "", "  Ask the ops team.", ""].join("\n");
    writePlan(repo, plan);
    const id = queueHumanTask(repo.dir, { unit: "TB1: Access", plan: "docs/plan.md", title: "Task 1: [HUMAN] Ask for access" });
    const wait = parkedWait(readEntry(repo.dir, id), null, parkedContext(repo.dir, readEntry(repo.dir, id)));

    const said = pb(repo, "human", "parked", id, replyWord(wait, wait.options[0]));

    assert.deepEqual(wait.options, ["I did it"]);
    assert.equal(said.code, 0, outputOf(said));
    assert.match(readFileSync(join(repo.dir, "docs", "plan.md"), "utf8"), /- \[x\] \*\*Task 1: \[HUMAN\] Ask for access\*\*/);
  });
});

// No message pb hands the session, the hooks, the pane or the skills holds a pb human line: the door stands in for it. The
// line lives on records (humanLine) and in the report, and pb --help lists the verbs. pb human config show only reads.
describe("no pb human line outside the report", () => {
  const VERB = /pb human (?:approve|base|task|cut-test|config(?! show)|parked|accept|adopt|take-base|reopen|leak|resume|allow-folder|answer)\b/;
  const code = ["cli", "shared-node", "hooks", "mod"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true })
      .filter((name) => /\.(mjs|ts|tsx)$/.test(name) && !/\.test\./.test(name) && !name.startsWith("testing/"))
      .map((name) => join(dir, name)),
  );
  const skills = readdirSync(join(ROOT, "skills"), { recursive: true }).filter((name) => name.endsWith(".md")).map((name) => join("skills", name));
  // A comment line, a help table's entry ("human x": "pb human x …") and the report's own file are no message.
  const isComment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);
  const isHelp = (line) => /^\s*"human [\w-]+": "/.test(line);
  const REPORT = new Set(["shared-node/report.mjs"]);
  // The one pb human line the session runs itself: under auto it takes a case out of the task with a cut (gate-rules.mjs SESSION_CUT).
  const SESSION_RUNS = /`pb human cut-test <test_case_id or gap id>\.\.\. --reason '[^`]*'`/g;

  test("no source line outside the report names one", () => {
    const found = [...code, ...skills].filter((file) => !REPORT.has(file)).flatMap((file) =>
      readFileSync(join(ROOT, file), "utf8").split("\n").map((line, i) => [line, i]).filter(([line]) => VERB.test(line.replace(SESSION_RUNS, "")) && !isComment(line) && !isHelp(line)).map(([line, i]) => `${file}:${i + 1}: ${line.trim().slice(0, 140)}`),
    );
    assert.deepEqual(found, []);
  });

  test("only the record's line builder types one", () => {
    const typing = code.filter((file) => /typedCommand\([^)]*`human /.test(readFileSync(join(ROOT, file), "utf8")));
    assert.deepEqual(typing, ["shared-node/verbs.mjs"]);
  });
});
