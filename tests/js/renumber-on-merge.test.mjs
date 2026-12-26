// Live, 2026-12-25: a unit's branch took in its base with a merge. The base brought a decision record with the unit's own
// record's number, so the unit's record was renumbered and its links updated, but one test still opened the old path and
// failed with ENOENT. The safety net sent the run to its mend, and every later attempt of the safety net stopped red in
// seconds without running the suite: the call that reads a stage's args always carries attempt 1 in its key, so the
// runner-return hook handed each new attempt attempt 1's suite and snapshot. Accepted recommendations reran the stage
// into the same replay, and the futile guard parked the unit for a one-line fix. Against the built stages, the real pb
// CLI and the real runner-return hook (pbArgs null: the hook answers each stage's first call, as it does live).
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { SAFETY_NET_SCRIPT, pb, stageArgs, startNamed } from "./built-then-broken.mjs";

after(removeTempDirs);

const OLD = "docs/decisions/0007-x.md";
const NEW = "docs/decisions/0008-x.md";
const BASE_RECORD = "docs/decisions/0007-y.md";
const OPENS = "tests/records.mjs";
const OPENS_TEST = `${OPENS}::opens-record`;

// The real hook answers the stage's first call, and runs its opening commands.
const hooked = (attempt) => ({ ...stageArgs(attempt), pbArgs: null });

// A unit built green on its task, whose own decision record a test opens by path; then a merge of the base that brought
// a record with the same number, and the unit's record renumbered with its test still on the old path.
async function builtThenRenumbered(mend) {
  const repo = makeRepo();
  const base = git(repo.dir, "rev-parse", "HEAD");
  mkdirSync(join(repo.dir, "docs", "decisions"), { recursive: true });
  repo.write(OLD, "# 7. X\n");
  repo.write(OPENS, `opens ${OLD}\n`);
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "the unit's decision record and a test that opens it");
  repo.outcomes({ marks: true, byContent: { t0: ["the change"], t1: ["the change"] }, opens: [OPENS_TEST] });
  const mends = [];
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    if (role === "create-test-placeholders") {
      if (key.endsWith(".a1")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: key.endsWith(".a1") ? ["tests/a.mjs"] : [], tests: [row("t0"), row("t1")] };
    }
    if ((role === "implement-code" || role === "implement-tests") && id === "-") {
      mends.push(prompt);
      return mend(repo);
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    if (role === "update-documentation") return { ambiguity: "", notes: "", commit_subject: "docs: nothing", files_changed: [], no_change_reason: "no doc names this" };
    throw new Error(`unexpected agent ${role} ${key}`);
  };
  const built = await runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, act) });
  assert.equal(built.result.stopReason, null, JSON.stringify(repo.ledger().stop));

  git(repo.dir, "checkout", "-q", "-b", "main", base);
  mkdirSync(join(repo.dir, "docs", "decisions"), { recursive: true });
  repo.write(BASE_RECORD, "# 7. Y\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "a decision record numbered 0007");
  git(repo.dir, "checkout", "-q", "feature");
  git(repo.dir, "merge", "-q", "--no-ff", "--no-edit", "main");
  git(repo.dir, "mv", OLD, NEW);
  git(repo.dir, "commit", "-q", "-m", "docs: renumber the unit's decision record to 0008 after the merge");
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({
    ...ledger,
    stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages],
    gates: { ...ledger.gates, "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } },
  }));
  return { repo, act, mends };
}

test("a test left on a path the merge's renumber moved is mended, the safety net's next attempt runs the suite and passes, and nothing parks", async () => {
  const { repo, act, mends } = await builtThenRenumbered((r) => {
    r.write(OPENS, `opens ${NEW}\n`);
    return { commit_subject: "point the record's test at its new number", files_changed: [OPENS] };
  });

  assert.deepEqual(startNamed(repo), { name: "code-safety-net", attempt: 1 });
  const red = await runScript(SAFETY_NET_SCRIPT, { ...hooked(1), agent: agents(repo, act) });
  assert.equal(red.result.sentBack, "code-tdd", JSON.stringify(red.result).slice(0, 400));

  assert.deepEqual(startNamed(repo), { name: "code-tdd", attempt: 2 });
  const mended = await runScript(STAGE_SCRIPT, { ...hooked(2), agent: agents(repo, act) });
  assert.equal(mended.result.stopReason, null, JSON.stringify(repo.ledger().stop));
  assert.equal(mends.length, 1, "one mend");
  assert.match(mends[0], new RegExp(OPENS_TEST.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the mend is handed the test on the old path");

  assert.deepEqual(startNamed(repo), { name: "code-safety-net", attempt: 2 });
  const net = await runScript(SAFETY_NET_SCRIPT, { ...hooked(2), agent: agents(repo, act) });

  const opening = join(repo.dir, ".pairingbuddy", "run", "task", "results", "code-safety-net.runner.args.r1.a2.json");
  assert.ok(existsSync(opening), "the second attempt ran its own suite and snapshot, not attempt 1's");
  assert.equal(repo.ledger().stop, null, JSON.stringify(repo.ledger().stop));
  assert.equal(net.result.stopReason, undefined, JSON.stringify(net.result).slice(0, 400));
  assert.equal(repo.ledger().stage.status, "done");
  assert.equal(repo.ledger().tests.full.attempt, 2, "the suite on record is the second attempt's");
  assert.doesNotMatch(pb(repo, "status", "--action").action ?? "", /unit park|futile|nothing changed since the last try/, "nothing parks");
});
