// A later human instruction wins over an approval that has not taken effect yet. Two units that clash, one approved to
// publish: the human says to rework it on top of the other before either goes out. pb unit rework withdraws the G:publish
// approval (recorded, with the reason), adds a rework task through the rework ledger like any other, and pb status then
// routes to the rework, never to publish; a withdrawn approval is never applied again. With --onto <unit> the unit is
// first restacked onto that unit's work (pb unit rebase --onto, by a merge); a conflict is left marked for the Mend, which
// the rework task names. pb unit park --hold keeps a unit parked until the human says go on.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readAutoRun } from "../../shared-node/auto-read.mjs";
import { holdDraft, recordDraft } from "../../shared-node/drafts.mjs";
import { withdrawApproval, withdrawnStanding } from "../../shared-node/gates.mjs";
import { readRun } from "../../shared-node/next-action.mjs";
import { parkedAnswers, parkedRoute, parkedWait, settlesItself } from "../../shared-node/parked-view.mjs";
import { ROOT, makeRepo, pb, pbWithEnv } from "./cli-repo-fixture.mjs";
import { SESSION } from "./tap-fixture.mjs";
import { FAKE_PR_URL, installGhShim, viewsEnv } from "./gh-shim-fixture.mjs";
import { evalGate, git, gitConfigPath, readUnitRecord } from "./publish-fixture.mjs";
import { changeLedger, changeUnit, ledgerFile, planFile, publishRun, statusAction, withPlan } from "./publishable-unit-fixture.mjs";

const PLAN_PATH = ".pairingbuddy/plan.md";
const outputOf = (result) => result.stderr + result.stdout;
function json(result) {
  assert.equal(result.code, 0, outputOf(result));
  return JSON.parse(result.stdout);
}

const plan = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
  "#### PR: Import", "", "- [ ] **Task B**", "", "  Add the import.", "",
].join("\n");

const parkedDir = (repo) => join(repo.dir, ".pairingbuddy", "parked");
const entryOf = (repo, id) => JSON.parse(readFileSync(join(parkedDir(repo), id, "parked.json"), "utf8"));
const parkedLedgerOf = (repo, id) => JSON.parse(readFileSync(join(parkedDir(repo), id, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
const parkedUnitOf = (repo, id) => JSON.parse(readFileSync(join(parkedDir(repo), id, ".pairingbuddy", "run", "unit.json"), "utf8"));
const keptLedgers = (repo) => {
  const dir = join(repo.dir, ".pairingbuddy", "reports", "runs");
  return existsSync(dir) ? readdirSync(dir).map((id) => join(dir, id, "ledger.json")).filter(existsSync).map((path) => JSON.parse(readFileSync(path, "utf8"))) : [];
};

// Export's publish run, drafted and approved by the human: pb status would publish it next.
function approvedExport() {
  const unit = publishRun({ approve: true });
  withPlan(unit.repo, plan);
  changeUnit(unit.repo, { type: "chore" });
  assert.match(statusAction(unit.repo), /Run node \S+ publish\b/);
  return unit;
}

const reworkTitle = /^- \[ \] \*\*Rework 1 in Export: /m;

// The unit's record of tasks it ran, for the titles a test ticks in the plan.
const recordTasks = (repo, ...titles) => {
  const tasks = readUnitRecord(repo).tasks ?? [];
  changeUnit(repo, { tasks: [...tasks, ...titles.map((title) => ({ ...tasks.at(-1), title }))] });
};

describe("pb unit rework on the open unit whose G:publish is approved", () => {
  test("withdraws the approval with the reason, adds a rework task, and status routes to the rework, not to publish", () => {
    const { repo } = approvedExport();

    const out = json(pb(repo, "unit", "rework", "Export", "build it on top of Import's flow"));

    assert.equal(out.withdrawn.gate, "G:publish");
    assert.match(out.task, /^Rework 1 in Export: /);
    assert.match(readFileSync(planFile(repo), "utf8"), reworkTitle, "the rework task is in the plan, in the unit");
    assert.equal(existsSync(ledgerFile(repo)), false, "the idle publish run ended: a new one drafts once the rework is done");
    const kept = keptLedgers(repo).find((ledger) => ledger.kind === "publish");
    assert.ok(kept, "the ended publish run is kept for the report");
    assert.equal(kept.gates["G:publish"], undefined, "the approval left the gates");
    const withdrawn = kept.voidedGates.find(({ gate }) => gate === "G:publish");
    assert.equal(withdrawn.record.answer, "approve");
    assert.match(withdrawn.reason, /build it on top of Import's flow/);
    assert.equal(withdrawn.withdrawn.by, "human");
    const question = readUnitRecord(repo).questions.at(-1);
    assert.equal(question.settled, "rework");
    assert.match(question.answer, /build it on top of Import's flow/);
    const action = statusAction(repo);
    assert.doesNotMatch(action, /Run node \S+ publish\b/);
    const next = json(pb(repo, "plan", "next", PLAN_PATH));
    assert.match(next.next.title, /^Rework 1 in Export: /);
  });

  test("numbers its task past the unit's ticked Rework tasks in the plan, which its record no longer names, and plan next takes it", () => {
    const { repo } = approvedExport();
    const reworked = plan.replace("- [x] **Task A**", "- [x] **Task A**\n\n  Add the export.\n\n- [x] **Rework 1 in Export: first change**\n\n  Change it.\n\n- [x] **Rework 2 in Export: second change**");
    writeFileSync(planFile(repo), reworked);
    // The unit ran them while its record was another's: the record names neither as a settled rework.
    recordTasks(repo, "Rework 1 in Export: first change", "Rework 2 in Export: second change");

    const out = json(pb(repo, "unit", "rework", "Export", "build it on top of Import's flow"));

    assert.match(out.task, /^Rework 3 in Export: /);
    const next = json(pb(repo, "plan", "next", PLAN_PATH));
    assert.match(next.next.title, /^Rework 3 in Export: /);
  });

  test("a plan holding pb's repeat of a ticked Rework title is renumbered by plan next, and the unit's settled rework follows", () => {
    const { repo } = approvedExport();
    json(pb(repo, "unit", "rework", "Export", "build it on top of Import's flow"));
    const title = readUnitRecord(repo).questions.at(-1).rework;
    assert.match(title, /^Rework 1 in Export: /);
    // An older pb wrote the repeat: the plan already held this title, ticked.
    const text = readFileSync(planFile(repo), "utf8");
    writeFileSync(planFile(repo), text.replace("- [x] **Task A**", `- [x] **Task A**\n\n  Add the export.\n\n- [x] **${title}**\n\n  Done before.`));
    recordTasks(repo, title);

    const next = json(pb(repo, "plan", "next", PLAN_PATH));

    const renumbered = title.replace(/^Rework 1 /, "Rework 2 ");
    assert.equal(next.next.title, renumbered);
    const after = readFileSync(planFile(repo), "utf8");
    assert.match(after, new RegExp(`^- \\[x\\] \\*\\*${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\*\\*`, "m"), "the ticked task keeps its title");
    assert.equal(readUnitRecord(repo).questions.at(-1).rework, renumbered);
  });

  test("a plan holding a human-made repeat still refuses, writing nothing", () => {
    const { repo } = approvedExport();
    const repeated = plan.replace("- [ ] **Task B**", "- [x] **Task B**\n\n  Done.\n\n- [ ] **Task B**");
    writeFileSync(planFile(repo), repeated);

    const refused = pb(repo, "plan", "next", PLAN_PATH);

    assert.equal(refused.code, 1, outputOf(refused));
    assert.match(outputOf(refused), /the plan has format problems, so nothing was written: 2 tasks are titled "Task B"/);
    assert.equal(readFileSync(planFile(repo), "utf8"), repeated);
  });

  test("an unknown unit is refused and nothing is touched", () => {
    const { repo } = approvedExport();
    const before = readFileSync(ledgerFile(repo), "utf8");

    const refused = pb(repo, "unit", "rework", "Nobody", "change it");

    assert.equal(refused.code, 1, outputOf(refused));
    assert.match(outputOf(refused), /Nobody/);
    assert.equal(readFileSync(ledgerFile(repo), "utf8"), before);
  });

  test("with no words it is a usage error", () => {
    const { repo } = approvedExport();
    const refused = pb(repo, "unit", "rework", "Export");
    assert.notEqual(refused.code, 0);
    assert.match(outputOf(refused), /usage: pb unit rework/);
  });
});

describe("pb unit rework on a parked unit whose G:publish is approved", () => {
  // The real run: Export approved from /pb-questions while parked; pb status would switch to it and publish.
  test("withdraws the approval in its parked run and status takes it up for the rework, then names the rework", () => {
    const { repo, id } = approvedParked();

    const out = json(pb(repo, "unit", "rework", "Export", "build it on top of Import's flow"));

    assert.equal(out.withdrawn.gate, "G:publish");
    const ledger = parkedLedgerOf(repo, id);
    assert.equal(ledger.gates["G:publish"], undefined);
    assert.match(ledger.voidedGates.at(-1).reason, /build it on top of Import's flow/);
    assert.equal(parkedUnitOf(repo, id).questions.at(-1).settled, "rework");
    assert.match(readFileSync(planFile(repo), "utf8"), reworkTitle);
    const action = statusAction(repo);
    assert.doesNotMatch(action, /answered its G:publish/, "the withdrawn approval is not what moves it");
    assert.match(action, new RegExp(`needs work first.*unit switch ${id}\\b`));
    json(pb(repo, "unit", "switch", id));
    const after = statusAction(repo);
    assert.doesNotMatch(after, /Run node \S+ publish\b/, "the withdrawn approval is never applied again");
    const next = json(pb(repo, "plan", "next", PLAN_PATH));
    assert.match(next.next.title, /^Rework 1 in Export: /);
  });
});

describe("pb unit rework --onto <unit>", () => {
  const ontoPlan = [
    "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
    "#### PR: First", "", `PR: ${FAKE_PR_URL}`, "", "- [x] **Task A**", "", "  Add the first part.", "",
    "#### PR: Second", "", "- [x] **Task B**", "", "  Build the second part.", "",
  ].join("\n");
  const commitFile = (repo, file, content, message) => {
    writeFileSync(join(repo.dir, file), content);
    git(repo, "add", file);
    git(repo, "commit", "-q", "-m", message);
    return git(repo, "rev-parse", "HEAD");
  };
  // An open unit "Second" with one commit of its own; "First" built on first-branch with an open pull request.
  function ontoRepo({ conflict = false } = {}) {
    const repo = makeRepo({ openTask: false, remote: true });
    json(pb(repo, "unit", "open", "--type", "feat", "--slug", "second"));
    const unit = readUnitRecord(repo);
    git(repo, "checkout", "-q", "-b", "first-branch", "origin/main");
    const firstTip = commitFile(repo, conflict ? "shared.txt" : "first.txt", "first\n", "first");
    git(repo, "push", "-q", "origin", "first-branch");
    git(repo, "checkout", "-q", unit.branch);
    const own = commitFile(repo, conflict ? "shared.txt" : "second.txt", "second\n", "second");
    writeFileSync(join(repo.dir, PLAN_PATH), ontoPlan);
    changeUnit(repo, { unit: "Second", plan: PLAN_PATH, commits: [own], under: [], otherUnits: [{ unit: "First", built: true, files: ["first.txt"] }] });
    const shim = installGhShim();
    return { repo, firstTip, own, ghEnv: shim.env(viewsEnv({ [FAKE_PR_URL]: { head: "first-branch", state: "OPEN" } })) };
  }

  test("restacks the unit onto the other unit's branch first, so the rework starts from its work", () => {
    const { repo, firstTip, ghEnv } = ontoRepo();

    const out = json(pbWithEnv(repo, ghEnv, "unit", "rework", "Second", "--onto", "First", "use First's flow, drop our copy"));

    assert.equal(out.restack.restacked, true, JSON.stringify(out));
    assert.equal(git(repo, "rev-parse", "HEAD^2"), firstTip, "First's head came in by a merge");
    assert.equal(readUnitRecord(repo).stackedOn.unit, "First");
    assert.match(readFileSync(join(repo.dir, PLAN_PATH), "utf8"), /^- \[ \] \*\*Rework 1 in Second: /m);
  });

  test("a conflict is left marked for the Mend, as a base merge's, and the rework task names it", () => {
    const { repo, own, firstTip, ghEnv } = ontoRepo({ conflict: true });

    const out = json(pbWithEnv(repo, ghEnv, "unit", "rework", "Second", "--onto", "First", "use First's flow, drop our copy"));

    assert.equal(out.restack.restacked, true, JSON.stringify(out));
    assert.deepEqual(out.restack.mend, ["shared.txt"]);
    assert.equal(git(repo, "rev-parse", "HEAD^1"), own);
    assert.equal(git(repo, "rev-parse", "HEAD^2"), firstTip);
    const unit = readUnitRecord(repo);
    assert.equal(unit.stackedOn.unit, "First");
    assert.deepEqual(unit.mergeConflicts.map(({ files }) => files), [["shared.txt"]]);
    const planText = readFileSync(join(repo.dir, PLAN_PATH), "utf8");
    const task = planText.slice(planText.indexOf("Rework 1 in Second"));
    assert.match(task, /shared\.txt/, "the rework knows the Mend comes first");
    assert.match(task, /First/);
  });
});

describe("pb unit rework <parked unit> --onto <unit>", () => {
  const threePlan = [
    "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
    "#### PR: First", "", "- [x] **Task A**", "", "  Add the first part.", "",
    "#### PR: Second", "", "- [x] **Task B**", "", "  Build the second part.", "",
    "#### PR: Third", "", "- [ ] **Task C**", "", "  Build the third part.", "",
  ].join("\n");
  const commitFile = (repo, file, content, message) => {
    writeFileSync(join(repo.dir, file), content);
    git(repo, "add", file);
    git(repo, "commit", "-q", "-m", message);
    return git(repo, "rev-parse", "HEAD");
  };
  const openUnit = (repo, name, file) => {
    json(pb(repo, "unit", "open", "--type", "feat", "--slug", name.toLowerCase()));
    const own = commitFile(repo, file, `${name}\n`, name);
    writeFileSync(join(repo.dir, PLAN_PATH), threePlan);
    changeUnit(repo, { unit: name, plan: PLAN_PATH, commits: [own] });
  };
  // First parked on its own branch, Second parked with a hold the session set, Third open.
  function threeUnits() {
    const repo = makeRepo({ openTask: false, remote: true });
    openUnit(repo, "First", "first.txt");
    const first = json(pb(repo, "unit", "park")).parked;
    openUnit(repo, "Second", "second.txt");
    const second = json(pb(repo, "unit", "park", "--hold", "restack it onto First first")).parked;
    openUnit(repo, "Third", "third.txt");
    return { repo, first, second };
  }
  // What a refused rework must leave as it was: every parked entry, the open unit and the checkout.
  const stateOf = (repo) => ({
    parked: Object.fromEntries(readdirSync(parkedDir(repo)).filter((id) => existsSync(join(parkedDir(repo), id, "parked.json"))).map((id) => [id, entryOf(repo, id)])),
    open: readUnitRecord(repo),
    branch: git(repo, "rev-parse", "--abbrev-ref", "HEAD"),
  });
  const refusedUntouched = (repo, result, before) => {
    assert.notEqual(result.code, 0, outputOf(result));
    assert.match(outputOf(result), /nothing was (touched|restacked)/i);
    assert.deepEqual(stateOf(repo), before, "a refused rework leaves everything as it was");
  };

  test("an --onto no unit answers to is refused before the parked unit is taken up", () => {
    const { repo } = threeUnits();
    const before = stateOf(repo);

    const result = pb(repo, "unit", "rework", "Second", "--onto", "Nowhere", "build on Nowhere");

    refusedUntouched(repo, result, before);
  });

  test("--onto the parked unit itself is refused before it is taken up", () => {
    const { repo, second } = threeUnits();
    const before = stateOf(repo);

    const result = pb(repo, "unit", "rework", "Second", "--onto", second, "build on itself");

    refusedUntouched(repo, result, before);
  });

  test("a dirty tree is refused before the parked unit is taken up", () => {
    const { repo } = threeUnits();
    writeFileSync(join(repo.dir, "notes.txt"), "mine\n");
    const before = stateOf(repo);

    const result = pb(repo, "unit", "rework", "Second", "--onto", "First", "build on First");

    refusedUntouched(repo, result, before);
  });

  test("a parked unit whose own branch is gone is refused before the open unit is set aside", () => {
    const { repo, second } = threeUnits();
    git(repo, "branch", "-D", entryOf(repo, second).branch);
    const before = stateOf(repo);

    const result = pb(repo, "unit", "rework", "Second", "--onto", "First", "build on First");

    refusedUntouched(repo, result, before);
  });

  // A file the open unit's branch ignores is untracked on the parked unit's: the tree is clean until the switch, and the
  // restack refuses only after it, so the switch is undone.
  test("a restack that refuses only after the switch is undone: the unit is parked again with its hold, the other unit open", () => {
    const { repo, second } = threeUnits();
    commitFile(repo, ".gitignore", "build.out\n", "ignore build output");
    writeFileSync(join(repo.dir, "build.out"), "built\n");
    const before = stateOf(repo);

    const result = pb(repo, "unit", "rework", "Second", "--onto", "First", "build on First");

    refusedUntouched(repo, result, before);
    assert.match(entryOf(repo, second).hold.reason, /restack it onto First first/);
    assert.equal(existsSync(join(repo.dir, "build.out")), true);
  });

  test("takes both units by their parked ids", () => {
    const { repo, first, second } = threeUnits();

    const out = json(pb(repo, "unit", "rework", second, "--onto", first, "use First's part"));

    assert.equal(out.restack.restacked, true, JSON.stringify(out));
    assert.equal(out.switched, second);
    assert.equal(readUnitRecord(repo).unit, "Second");
    assert.equal(readUnitRecord(repo).stackedOn.unit, "First");
  });

  test("takes both units by their plan titles", () => {
    const { repo, second } = threeUnits();

    const out = json(pb(repo, "unit", "rework", "Second", "--onto", "First", "use First's part"));

    assert.equal(out.restack.restacked, true, JSON.stringify(out));
    assert.equal(out.switched, second);
    assert.equal(readUnitRecord(repo).stackedOn.unit, "First");
    assert.ok(typeof out.setAside === "string", "Third was set aside");
  });
});

describe("pb unit switch that cannot take the parked unit up", () => {
  // One unit parked, another open: what a refused switch must leave as it was.
  function parkedAndOpen() {
    const repo = makeRepo({ openTask: false, remote: true });
    json(pb(repo, "unit", "open", "--type", "feat", "--slug", "parked"));
    const branch = readUnitRecord(repo).branch;
    const id = json(pb(repo, "unit", "park")).parked;
    json(pb(repo, "unit", "open", "--type", "feat", "--slug", "kept"));
    return { repo, id, branch };
  }
  const refusedBeforeSetAside = (repo, id) => {
    const open = readUnitRecord(repo);
    const entry = entryOf(repo, id);

    const result = pb(repo, "unit", "switch", id);

    assert.notEqual(result.code, 0, outputOf(result));
    assert.match(outputOf(result), /Nothing was touched/);
    assert.deepEqual(readUnitRecord(repo), open, "the open unit stays open");
    assert.deepEqual(entryOf(repo, id), entry, "the parked unit stays parked as it was");
    assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), open.branch);
  };

  test("a parked unit whose branch is gone is refused before the open unit is set aside", () => {
    const { repo, id, branch } = parkedAndOpen();
    git(repo, "branch", "-D", branch);

    refusedBeforeSetAside(repo, id);
  });

  test("a git config pb cannot read is refused before the open unit is set aside", () => {
    const { repo, id } = parkedAndOpen();
    writeFileSync(gitConfigPath(repo), "{ not json");

    refusedBeforeSetAside(repo, id);
  });
});

describe("pb unit park --hold", () => {
  test("an approved unit parked with a hold reason stays parked: status does not route back to it", () => {
    const { repo } = approvedExport();

    const out = json(pb(repo, "unit", "park", "--hold", "rework it on top of Import first"));

    const entry = entryOf(repo, out.parked);
    assert.match(entry.hold.reason, /rework it on top of Import first/);
    assert.doesNotMatch(statusAction(repo), new RegExp(`unit switch ${out.parked}\\b`));
    const wait = parkedWait({ ...entry, id: out.parked }, null);
    assert.match(wait.ask, /rework it on top of Import first/);
    assert.ok(parkedAnswers(entry, null).includes("go-on"));
  });

  test("the human's go-on releases the hold and pb takes the unit up again", () => {
    const { repo } = approvedExport();
    const id = json(pb(repo, "unit", "park", "--hold", "wait for Import")).parked;

    json(pb(repo, "human", "parked", id, "go-on"));

    assert.equal(entryOf(repo, id).hold, undefined);
    assert.match(statusAction(repo), new RegExp(`unit switch ${id}\\b`));
  });

  test("pb unit rework on a held unit releases the hold for the rework", () => {
    const { repo } = approvedExport();
    const id = json(pb(repo, "unit", "park", "--hold", "wait for Import")).parked;

    json(pb(repo, "unit", "rework", "Export", "build it on top of Import's flow"));

    assert.equal(entryOf(repo, id).hold, undefined);
    assert.match(statusAction(repo), new RegExp(`unit switch ${id}\\b`));
  });

  test("park with no hold says in its help what it does to a unit whose next step is publish", () => {
    const help = pb(makeRepo({ openTask: false }), "unit", "park", "--help");
    assert.match(outputOf(help), /--hold/);
    assert.match(outputOf(help), /publish/);
  });

  test("its help says an already parked unit can be held by its name", () => {
    const help = pb(makeRepo({ openTask: false }), "unit", "park", "--help");
    assert.match(outputOf(help), /pb unit park \[<unit>\] --hold|<unit>/);
    assert.match(outputOf(help), /already parked/);
  });
});

// Export parked with no hold, its G:publish then approved from /pb-questions: pb status would switch to it and publish.
function approvedParked() {
  const unit = publishRun({ approve: false });
  withPlan(unit.repo, plan);
  changeUnit(unit.repo, { type: "chore" });
  assert.equal(evalGate(unit.repo).result, "needs-human");
  const id = json(pb(unit.repo, "unit", "park")).parked;
  assert.equal(pb(unit.repo, "human", "parked", id, "publish").code, 0);
  assert.match(statusAction(unit.repo), new RegExp(`unit switch ${id}\\b`));
  return { ...unit, id };
}

const HELD_WHY = "restack it onto Import first";
const switchTo = (id) => new RegExp(`unit switch ${id}\\b`);

describe("pb unit park <unit> --hold on a unit already parked", () => {
  test("holds the parked unit by its plan title: its approved publish is no longer taken up", () => {
    const { repo, id } = approvedParked();

    const out = json(pb(repo, "unit", "park", "Export", "--hold", HELD_WHY));

    assert.equal(out.held, id);
    const entry = entryOf(repo, id);
    assert.equal(entry.hold.reason, HELD_WHY);
    assert.equal(entry.kind, "publish", "the unit stays parked as it was");
    assert.match(parkedWait({ ...entry, id }, parkedLedgerOf(repo, id)).ask, /restack it onto Import first/);
  });

  test("names the unit by its parked id or its branch too", () => {
    const { repo, id } = approvedParked();
    const branch = entryOf(repo, id).branch;

    assert.equal(json(pb(repo, "unit", "park", id, "--hold", HELD_WHY)).held, id);
    assert.equal(json(pb(repo, "unit", "park", branch, "--hold", "still waiting")).held, id);
    assert.equal(entryOf(repo, id).hold.reason, "still waiting");
  });

  test("a name no unit answers to is refused and nothing is touched", () => {
    const { repo, id } = approvedParked();
    const before = readFileSync(join(parkedDir(repo), id, "parked.json"), "utf8");

    const refused = pb(repo, "unit", "park", "Nobody", "--hold", HELD_WHY);

    assert.equal(refused.code, 1, outputOf(refused));
    assert.match(outputOf(refused), /Nobody/);
    assert.equal(readFileSync(join(parkedDir(repo), id, "parked.json"), "utf8"), before);
  });

  test("a unit named with no hold reason is a usage error", () => {
    const { repo } = approvedParked();
    for (const args of [["Export"], ["Export", "--hold"], ["Export", "--hold", "  "], ["--hold"]]) {
      const refused = pb(repo, "unit", "park", ...args);
      assert.notEqual(refused.code, 0, args.join(" "));
      assert.match(outputOf(refused), /usage: pb unit park/, args.join(" "));
    }
  });

  test("the human's go-on releases the hold, and pb takes the unit up again", () => {
    const { repo, id } = approvedParked();
    const why = entryOf(repo, id).why;
    json(pb(repo, "unit", "park", "Export", "--hold", HELD_WHY));

    json(pb(repo, "human", "parked", id, "go-on"));

    assert.equal(entryOf(repo, id).hold, undefined);
    assert.equal(entryOf(repo, id).why, why, "its own wait is back");
    assert.match(statusAction(repo), switchTo(id));
  });
});

// Every route that takes a parked unit up again skips one held for the human.
describe("a held parked unit is taken up by no route", () => {
  test("pb status --action does not switch to it", () => {
    const { repo, id } = approvedParked();
    json(pb(repo, "unit", "park", "Export", "--hold", HELD_WHY));
    assert.doesNotMatch(statusAction(repo), switchTo(id));
  });

  test("the stop hook's read of the run, with a human or under auto, does not switch to it", () => {
    const { repo, id } = approvedParked();
    json(pb(repo, "unit", "park", "Export", "--hold", HELD_WHY));
    assert.doesNotMatch(String(readRun(ROOT, repo.dir).action), switchTo(id));
    assert.doesNotMatch(String(readAutoRun(ROOT, repo.dir, SESSION).action), switchTo(id));
  });

  test("an approved held unit is not switched to at another unit's task boundary to publish", () => {
    const { repo, id } = approvedParked();
    json(pb(repo, "unit", "open", "--type", "feat", "--slug", "other"));
    assert.match(statusAction(repo), switchTo(id), "with no hold, the boundary takes the approved unit up");
    json(pb(repo, "unit", "park", "Export", "--hold", HELD_WHY));

    assert.doesNotMatch(statusAction(repo), switchTo(id));
  });

  test("a draft rework of the held unit does not take it up either", () => {
    const { repo, id } = approvedParked();
    const { branch } = entryOf(repo, id);
    recordDraft(repo.dir, { unit: "Export", url: FAKE_PR_URL, branch });
    holdDraft(repo.dir, "Export", "rename the flag");
    json(pb(repo, "unit", "park", "Export", "--hold", HELD_WHY));

    const action = statusAction(repo);

    assert.doesNotMatch(action, switchTo(id));
    assert.doesNotMatch(action, new RegExp(`git switch ${branch}\\b`));
  });

  test("a held unit pb set aside is never settled by pb in auto mode, nor retried on a new build or base", () => {
    const AUTO_LEDGER = { policy: { mode: "auto", source: "permission_mode" }, stop: null, needsHuman: null };
    const REFUSAL = { verb: "task end", message: "a test went missing", lines: ["pb human accept"], at: "2026-12-23T10:00:00.000Z" };
    const aside = { id: "001-export", unit: "Export", kind: "decision", held: true, selfFault: true, failure: "pb task end refused", failureKey: "refused", offered: ["failure:refused"], head: "abc1234" };
    const unit = { tasks: [{ title: "Task A", headSha: "abc1234", fullSuite: { passed: true, head: "abc1234" } }] };
    assert.equal(settlesItself(aside, AUTO_LEDGER, { refusal: REFUSAL, unit }), true, "with no hold, pb settles it");
    const held = { ...aside, hold: { reason: HELD_WHY } };

    assert.equal(settlesItself(held, AUTO_LEDGER, { refusal: REFUSAL, unit }), false);
    assert.equal(parkedRoute(held, AUTO_LEDGER, { refusal: REFUSAL, unit }), null);
    assert.equal(parkedRoute({ ...held, offered: [], pbBuild: "old" }, AUTO_LEDGER, { refusal: REFUSAL, build: "new", unit }), null);
  });
});

describe("pb gate withdraw", () => {
  test("pb's own G:publish pass, withdrawn, is not passed again by pb on the same HEAD: the human is asked", () => {
    const { repo, head } = publishRun({ approve: false });
    // pb's own pass at HEAD, as the auto policy records it.
    changeLedger(repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "auto", answer: "approve", headSha: head } } }));

    const out = json(pb(repo, "gate", "withdraw", "G:publish", "the human said hold it for the other unit"));

    assert.equal(out.withdrawn.source, "auto");
    const ledger = JSON.parse(readFileSync(ledgerFile(repo), "utf8"));
    assert.equal(ledger.gates["G:publish"], undefined);
    assert.equal(ledger.voidedGates.at(-1).withdrawn.by, "human");
    const again = evalGate(repo);
    assert.equal(again.result, "needs-human", JSON.stringify(again));
    assert.match(again.reason, /withdrawn/);
  });

  test("a gate whose next stage started is refused: its answer took effect", () => {
    const repo = makeRepo({ ledger: { stages: [{ name: "code-config", status: "active" }] } });

    const refused = pb(repo, "gate", "withdraw", "G:type", "change of plan");

    assert.equal(refused.code, 1, outputOf(refused));
    assert.match(outputOf(refused), /took effect/);
  });
});

describe("pb human parked <id> rework on an approved parked unit", () => {
  test("withdraws the approval, so the unit is taken up for the rework and never to publish", () => {
    const unit = publishRun({ approve: false });
    withPlan(unit.repo, plan);
    changeUnit(unit.repo, { type: "chore" });
    assert.equal(evalGate(unit.repo).result, "needs-human");
    const { repo } = unit;
    const id = json(pb(repo, "unit", "park")).parked;
    json(pb(repo, "human", "parked", id, "publish"));

    json(pb(repo, "human", "parked", id, "rework", "build", "it", "on", "Import"));

    const ledger = parkedLedgerOf(repo, id);
    assert.equal(ledger.gates["G:publish"], undefined);
    assert.match(ledger.voidedGates.at(-1).reason, /build it on Import/);
    assert.doesNotMatch(statusAction(repo), /answered its G:publish/);
  });
});

describe("a withdrawn approval is never applied again", () => {
  const ledger = (gates) => ({ gates, voidedGates: [], seq: 1 });

  test("any gate's record, the human's or pb's own, can be withdrawn with its reason", () => {
    const auto = withdrawApproval(ledger({ "G:type": { source: "auto" } }), "G:type", { reason: "the human said wait", by: "human", headSha: "abc" });
    assert.equal(auto.gates["G:type"], undefined);
    assert.deepEqual(auto.voidedGates.at(-1).record, { source: "auto" });
    assert.match(auto.voidedGates.at(-1).reason, /the human said wait/);
    assert.equal(auto.voidedGates.at(-1).withdrawn.headSha, "abc");
  });

  test("a gate whose approval was withdrawn at this HEAD is not passed by pb again; at a new HEAD it is", () => {
    const withdrawn = withdrawApproval(ledger({ "G:publish": { source: "human", answer: "approve" } }), "G:publish", { reason: "rework first", by: "human", headSha: "abc" });
    assert.match(withdrawnStanding(withdrawn, "G:publish", "abc"), /rework first/);
    assert.equal(withdrawnStanding(withdrawn, "G:publish", "def"), null);
    assert.equal(withdrawnStanding(withdrawn, "G:type", "abc"), null);
  });

  test("a parked unit whose approval was withdrawn is not routed to publish", () => {
    const entry = { id: "p1", kind: "publish", unit: "Export", head: "abc" };
    const approved = { gates: { "G:publish": { source: "human", answer: "approve" } }, needsHuman: null };
    assert.equal(parkedRoute(entry, approved).route, "approved");
    const withdrawn = withdrawApproval({ ...approved, voidedGates: [] }, "G:publish", { reason: "rework first", by: "human", headSha: "abc" });
    assert.equal(parkedRoute(entry, withdrawn), null);
  });
});
