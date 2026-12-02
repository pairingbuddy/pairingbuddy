import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { blockOf, runScript } from "./harness.mjs";
import { ROOT, agents, git, makeRepo, removeTempDirs } from "./real-cli-repo.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";

// The stop family in the review stages: the built code-safety-net stage runs against the real CLI, with stand-in agents.
// A lens finds one thing in src.mjs; the queue scripts the fixer's tries, then the fixer does its job. The invariant:
// the stage finishes (its findings fixed, or left as is at the cap or on a named blocker), or stops only for something
// the human must clear, in plain words. The fix loop is shared by intake, scenarios, the spike write-up and the PR draft.
after(removeTempDirs);

const STAGE_SCRIPT = join(ROOT, "workflows", "code-safety-net.js");
const FINDING = { rule: "magic value", severity: "medium", kind: "fix-here", title: "A magic value", claim: "src.mjs holds a magic value.", where: "src.mjs" };
const SAFETY_NET = "code-safety-net";

// A finished bug fix up to the safety net: t0 is real and passes, and its code is committed.
function reviewRepo() {
  const repo = makeRepo({ ids: ["t0"] });
  repo.outcomes({ byContent: ["t0"] });
  repo.write("tests/a.mjs", "real t0\n");
  repo.write("src.mjs", "the change\n");
  git(repo.dir, "add", "tests/a.mjs", "src.mjs");
  git(repo.dir, "commit", "-q", "-m", "fix: the change");
  const ledger = repo.ledger();
  const done = ["intake", "code-scenarios", "code-tdd"].map((name) => ({ name, status: "done", attempt: 1 }));
  writeLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), {
    ...ledger,
    stage: { name: SAFETY_NET, status: "active", runId: "wf_9", attempt: 1, startedAt: null },
    stages: done,
  });
  return repo;
}

const srcTokens = (repo) => readFileSync(join(repo.dir, "src.mjs"), "utf8").split("\n").filter(Boolean);
const fixReturn = (over) => ({ ambiguity: "", notes: "", approach: "name the value", no_change_reason: "", commit_subject: "refactor: name the magic value", files_changed: ["src.mjs"], ...over });

// The fixer's outcomes. Each writes the tree and returns what a real refactor-code agent would.
const FIX = {
  breaksTests: ({ repo }) => {
    repo.write("src.mjs", "named value\n");
    return fixReturn({ approach: "rewrite the module" });
  },
  blocked: () => fixReturn({ ambiguity: "the value is set by the test file, which a code fixer may not change", approach: "", files_changed: [] }),
  empty: () => fixReturn({ approach: "", files_changed: [] }),
  none: () => null,
  unchangedListed: () => fixReturn({ approach: "nothing" }),
  stray: ({ repo }) => {
    repo.write("src.mjs", `${srcTokens(repo).join("\n")}\nnamed value\n`);
    repo.write("notes.txt", "scratch\n");
    return fixReturn({});
  },
  testFile: ({ repo }) => {
    repo.write("src.mjs", `${srcTokens(repo).join("\n")}\nnamed value\n`);
    repo.write("tests/a.mjs", "real t0, renamed by the fixer\n");
    return fixReturn({ files_changed: ["src.mjs", "tests/a.mjs"] });
  },
  // The checker says the fix went the wrong way.
  wrongWay: ({ repo, n }) => {
    repo.write("src.mjs", `${srcTokens(repo).filter((t) => !t.startsWith("try")).join("\n")}\ntry ${n}\n`);
    return fixReturn({ approach: `approach ${n}` });
  },
};

const fixDone = ({ repo }) => {
  repo.write("src.mjs", `${srcTokens(repo).filter((t) => !t.startsWith("try") && t !== "named value").join("\n")}\nnamed value\n`);
  return fixReturn({});
};

// Stops only the human can clear: none is expected here, since the cap and a blocker both leave the finding as is.
const allowedStop = () => false;

async function runCase(queue) {
  const repo = reviewRepo();
  const left = [...queue];
  let tries = 0;
  let wrongWay = false;
  let firstLens = null;
  const act = (role, key, prompt) => {
    if (role === "lens") {
      const lens = JSON.parse(blockOf(prompt, "lens"));
      firstLens ??= lens;
      return { ambiguity: null, not_checked: null, findings: lens === firstLens ? [FINDING] : [] };
    }
    if (role === "refuter") return { finding_id: /^Finding id: (.+)$/m.exec(prompt)[1], verdict: "survives", reason: "it is there", ambiguity: null, not_checked: null };
    if (role === "refactor-code" || role === "refactor-tests") {
      tries += 1;
      const ctx = { repo, n: tries };
      if (left.length === 0) return fixDone(ctx);
      const outcome = left.shift();
      wrongWay = outcome === "wrongWay";
      return FIX[outcome](ctx);
    }
    if (role === "course-checker") {
      const findingId = JSON.parse(blockOf(prompt, "findings"))[0].id;
      const verdict = wrongWay ? "wrong-direction" : "better";
      wrongWay = false;
      return { finding_id: findingId, verdict, mistake: verdict === "better" ? "none" : "other", what_went_wrong: verdict === "better" ? "" : "it went the wrong way" };
    }
    if (role === "update-documentation") return { ambiguity: "", notes: "", commit_subject: "docs: nothing to add", files_changed: [], no_change_reason: "no doc names this" };
    throw new Error(`unexpected agent ${role}`);
  };
  const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });
  const ledger = repo.ledger();
  const label = queue.join(" → ") || "-";
  if (ledger.stop !== null) {
    assert.ok(allowedStop(queue, ledger.stop), `${label}: a stop pb could have recovered from: ${JSON.stringify(ledger.stop)}`);
    return;
  }
  assert.equal(result.stopReason ?? null, null, `${label}: the stage stopped with no stop in the ledger`);
  assert.equal(ledger.stage.status, "done", `${label}: the stage did not finish: ${JSON.stringify(result.runner?.result ?? result)}`);
}

const FULL = process.env.PB_MATRIX === "full";
const OUTCOMES = Object.keys(FIX);
const pairs = OUTCOMES.flatMap((a) => OUTCOMES.map((b) => [a, b]));
const CASES = [
  ...OUTCOMES.map((o) => [o]),
  ...(FULL ? pairs : pairs.filter((_, i) => i % 9 === 0)),
  // Five tries the checker turns down reach the cap: the finding is left as is and the stage finishes.
  ["wrongWay", "wrongWay", "wrongWay", "wrongWay", "wrongWay"],
];

describe("the stop family in the review: a fix loop that stumbles still lets the safety net finish", { concurrency: 8 }, () => {
  for (const queue of CASES) test(`${queue.join(" → ")} → done`, () => runCase(queue));
});

// The live stop of 2026-12-02: the build ended with a test red, and the safety net spent its five fixes on a failure
// none of them caused. Now the suite runs before the first fix: red, the run goes back to the build, with no fix spent
// and no stop; red again after the build reran, it stops, and the stop says to report and wait.
describe("a suite already red when the safety net starts", () => {
  const redReview = (ledgerOver = {}) => {
    const repo = reviewRepo();
    repo.write("tests/a.mjs", "broken t0\n");
    git(repo.dir, "commit", "-q", "-am", "test: a shared fixture change that broke t0");
    writeLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), { ...repo.ledger(), ...ledgerOver });
    return repo;
  };
  const noFixer = (role) => {
    if (["refactor-code", "refactor-tests", "lens", "update-documentation"].includes(role)) throw new Error(`no ${role} should run on a red suite`);
    throw new Error(`unexpected agent ${role}`);
  };

  test("sends the run back to the build, with no fix spent and no stop", async () => {
    const repo = redReview();

    const { result } = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, noFixer) });

    const ledger = repo.ledger();
    assert.equal(ledger.stop, null, JSON.stringify(ledger.stop));
    assert.equal(result.sentBack, "code-tdd");
    assert.equal(ledger.stage.status, "failed", "the safety net's attempt is void");
    assert.equal(ledger.stages.find(({ name }) => name === "code-tdd").status, "redo");
    assert.equal((ledger.fixes?.rollbacks ?? []).length, 0, "no fix was tried");
  });

  test("a second red after the build reran stops the run, saying to report and wait", async () => {
    const repo = redReview({ sentBack: [{ from: SAFETY_NET, to: "code-tdd", seq: 1 }] });

    await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, noFixer) });

    const { stop } = repo.ledger();
    assert.equal(stop?.code, "step-failed");
    assert.match(stop.options.join(" "), /do not try to fix pb/i);
  });
});
