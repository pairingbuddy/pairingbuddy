// Green is the goal; guardrails protect its meaning (ARCHITECTURE.md, Guardrail principles). A guardrail checks the
// intent (is it tested, proven able to fail, nothing lost?), not the usual shape, and a valid state whose intent holds is
// taken: a planned test that passes at once because the behaviour is there (once pb's tiny mutation sees it fail), a
// planned test already there that fails for the right reason, and a task whose behaviour is all built. One case each,
// against the built code-tdd stage and the real pb CLI, on a synthetic repo.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";

import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";

after(removeTempDirs);

const MUTATION = { file: "src.mjs", diff: "@@ -1 +1 @@\n-the change\n+broken\n" };

// The well-behaved build. hooks change a step; refusals keeps what each retry was told.
function build(repo, hooks = {}) {
  const tries = {};
  const refusals = [];
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    if (prompt.includes("<previous_refusal>")) refusals.push({ name, text: prompt.slice(prompt.indexOf("<previous_refusal>")) });
    const hooked = hooks[role]?.(id, tries[name]);
    if (hooked !== undefined) return hooked;
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 1, test_cases_total: 1, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role}`);
  };
  return { act, tries, refusals };
}

// A repo whose t0 needs "the change" in src.mjs; before the task, src.mjs and tests/a.mjs hold what `before` says.
function repoWith(before) {
  const repo = makeRepo({ ids: ["t0"], taskType: "new_feature" });
  for (const [file, text] of Object.entries(before)) repo.write(file, text);
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "before the task");
  repo.outcomes({ marks: true, byContent: { t0: ["the change"] } });
  return repo;
}

const run = (repo, stand) => runScript(STAGE_SCRIPT, { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent: agents(repo, stand.act) });

// The placeholders step finds t0 already written: it lists it and writes nothing.
const listsWrittenTest = { "create-test-placeholders": () => ({ commit_subject: "t0 is already written", files_changed: [], tests: [row("t0")] }) };
// RED finds t0 already as it should be: it changes nothing, naming the mutation that breaks the behaviour.
const redChangesNothing = { "implement-tests": () => ({ commit_subject: "t0 already checks it", files_changed: [], mutation: MUTATION }) };

test("a planned test that passes at once because the behaviour is there is taken once pb's tiny mutation sees it fail: no stop, no cut", async () => {
  const repo = repoWith({ "src.mjs": "the change\n" });
  const stand = build(repo, {
    "create-test-placeholders": () => {
      repo.write("tests/a.mjs", "placeholder t0\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0")] };
    },
    "implement-tests": () => {
      repo.write("tests/a.mjs", "real t0\n");
      return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"], mutation: MUTATION };
    },
  });

  const { result } = await run(repo, stand);

  assert.equal(result.stopReason, null, JSON.stringify({ stop: repo.ledger().stop, refusals: stand.refusals }));
  assert.deepEqual(stand.refusals, []);
  const { perTest, cut } = repo.ledger().tests;
  assert.equal(perTest.t0.covered.proof.file, "src.mjs", "pb's proof saw it fail");
  assert.equal(cut, undefined, "no test cut");
  assert.equal(stand.tries["implement-code t0"], undefined, "no code to write");
});

test("a planned test already there that fails for the right reason is its RED with no edit, and GREEN closes it", async () => {
  const repo = repoWith({ "tests/a.mjs": "real t0\n" });
  const stand = build(repo, { ...listsWrittenTest, "implement-tests": () => ({ commit_subject: "t0 already fails rightly", files_changed: [] }) });

  const { result } = await run(repo, stand);

  assert.equal(result.stopReason, null, JSON.stringify({ stop: repo.ledger().stop, refusals: stand.refusals }));
  assert.deepEqual(stand.refusals, []);
  const t0 = repo.ledger().tests.perTest.t0;
  assert.equal(t0.red.done, true, "its failure stood as RED");
  assert.equal(t0.green.done, true);
});

test("a task whose behaviour is all built ends done: every planned test passes and is proven, and nothing is refused", async () => {
  const repo = repoWith({ "src.mjs": "the change\n", "tests/a.mjs": "real t0\n" });
  const stand = build(repo, { ...listsWrittenTest, ...redChangesNothing });

  const { result } = await run(repo, stand);

  assert.equal(result.stopReason, null, JSON.stringify({ stop: repo.ledger().stop, refusals: stand.refusals }));
  assert.deepEqual(stand.refusals, []);
  assert.equal(repo.ledger().tests.perTest.t0.covered.proof.file, "src.mjs");
  assert.equal(stand.tries["implement-code t0"], undefined, "nothing to build");
});
