// Scenario: a check is red at a stage's start, and the commit that turned it red is pb's own (a review fix that broke a
// test fixture's types was committed; the next start stopped on it, reran three times the same way, and asked the human
// "the build left a test failing"). pb names the check, its error, the commit and whether it was pb's own, mends its own
// commit before it asks (revert or fix), and never reruns the same red at the same HEAD. Pure rules, synthetic records.
import { test } from "node:test";
import assert from "node:assert/strict";

import { CHECK_EXCERPT_MAX, checkExcerpt, checkRedText, fixProposal, mendChoice, redCause, redChecks, redSignature, sameRedStart, withGreenChecks } from "../../shared-node/check-red.mjs";
import { futileRerun } from "../../shared-node/futile-rerun.mjs";

const TSC_ERROR = "test/fixtures/order.ts(4,3): error TS2322: Type 'string' is not assignable to type 'number'.";
const typecheckRun = (excerpt = TSC_ERROR) => ({ runner: "lint", argv: ["npm", "run", "typecheck"], exitCode: 2, timedOut: false, excerpt });
const greenTestRun = { runner: "js", argv: ["node", "--test"], exitCode: 0, timedOut: false, excerpt: "ok" };

const FIX = { sha: "f1".repeat(20), subject: "refactor: share the order fixture" };
const GREEN = { sha: "a0".repeat(20), subject: "feat: add order totals" };
const checkpoints = [{ step: "green", sha: GREEN.sha, key: "code-tdd.green.t1.r1.a1" }, { step: "fix", sha: FIX.sha, key: "code-safety-net.fix.g1.r1.a1" }];

test("the red checks of a run are its failing runs, each with its command and its error", () => {
  const checks = redChecks([greenTestRun, typecheckRun()]);

  assert.deepEqual(checks.map(({ key, command }) => [key, command]), [["lint npm run typecheck", "npm run typecheck"]]);
  assert.match(checks[0].excerpt, /TS2322/);
});

test("the excerpt is short: the output's end, after an ellipsis, on one line", () => {
  const long = `${"x".repeat(2000)}\n${TSC_ERROR}`;

  const excerpt = checkExcerpt(long);

  assert.ok(excerpt.length <= CHECK_EXCERPT_MAX, `${excerpt.length} chars`);
  assert.ok(excerpt.startsWith("…"));
  assert.ok(excerpt.endsWith(TSC_ERROR));
  assert.ok(!excerpt.includes("\n"));
  assert.equal(checkExcerpt("  short error \n"), "short error");
});

test("the same check failing the same way is the same red, whatever its times; another error is not", () => {
  const one = redSignature(redChecks([typecheckRun(`${TSC_ERROR}\nDone in 3.2s`)]));

  assert.equal(redSignature(redChecks([typecheckRun(`${TSC_ERROR}\nDone in 4.7s`)])), one);
  assert.notEqual(redSignature(redChecks([typecheckRun("src/a.ts(1,1): error TS2304: Cannot find name 'x'.")])), one);
});

// ---------- which commit turned it red ----------

test("one commit since the check last passed: that commit, pb's own when the ledger lists it", () => {
  const cause = redCause({ since: [FIX], pbCommits: [GREEN.sha, FIX.sha], checkpoints });

  assert.deepEqual([cause.known, cause.own, cause.commit.sha, cause.commit.step], [true, true, FIX.sha, "fix"]);
});

test("a commit pb did not make is never pb's own", () => {
  const cause = redCause({ since: [{ sha: "c0".repeat(20), subject: "wip" }], pbCommits: [GREEN.sha], checkpoints });

  assert.equal(cause.own, false);
});

test("several commits since it last passed: pb names them all, and they are pb's own only when every one is", () => {
  assert.deepEqual([redCause({ since: [GREEN, FIX], pbCommits: [GREEN.sha, FIX.sha], checkpoints }).own, redCause({ since: [GREEN, FIX], pbCommits: [GREEN.sha, FIX.sha], checkpoints }).commit], [true, null]);
  assert.equal(redCause({ since: [GREEN, FIX], pbCommits: [FIX.sha], checkpoints }).own, false);
});

test("no record of the check passing: pb cannot name the commit, and does not call it its own", () => {
  for (const since of [null, []]) assert.deepEqual(redCause({ since, pbCommits: [FIX.sha], checkpoints }), { known: false, own: false, commit: null, commits: [] });
});

// ---------- what pb does with a red check ----------

test("pb's lone review fix at HEAD is reverted: the tree goes back to the one every check last passed on", () => {
  const cause = redCause({ since: [FIX], pbCommits: [FIX.sha], checkpoints });

  assert.equal(mendChoice({ cause, head: FIX.sha }), "revert");
});

test("a build commit, several commits, or a fix no longer at HEAD goes to a fixer with the error: a revert would undo the task's work", () => {
  assert.equal(mendChoice({ cause: redCause({ since: [GREEN], pbCommits: [GREEN.sha], checkpoints }), head: GREEN.sha }), "fix");
  assert.equal(mendChoice({ cause: redCause({ since: [GREEN, FIX], pbCommits: [GREEN.sha, FIX.sha], checkpoints }), head: FIX.sha }), "fix");
  assert.equal(mendChoice({ cause: redCause({ since: [FIX], pbCommits: [FIX.sha], checkpoints }), head: "later" }), "fix");
});

test("a commit that is not pb's own, or an unknown cause, goes to the build to mend, never to the human", () => {
  assert.equal(mendChoice({ cause: redCause({ since: [FIX], pbCommits: [], checkpoints }), head: FIX.sha }), "build");
  assert.equal(mendChoice({ cause: redCause({ since: null, pbCommits: [], checkpoints }), head: FIX.sha }), "build");
});

test("a Mend's red goes to a fixer whatever commit turned it red: it has no behaviour a build could test first", () => {
  assert.equal(mendChoice({ cause: redCause({ since: [FIX], pbCommits: [], checkpoints }), head: FIX.sha, mend: true }), "fix");
  assert.equal(mendChoice({ cause: redCause({ since: null, pbCommits: [], checkpoints }), head: FIX.sha, mend: true }), "fix");
  assert.equal(mendChoice({ cause: redCause({ since: [FIX], pbCommits: [FIX.sha], checkpoints }), head: FIX.sha, mend: true }), "revert", "pb's lone review fix at HEAD is still reverted");
});

// ---------- no identical rerun ----------

test("a start red the same way at the same HEAD as an earlier start of the stage is the same red", () => {
  const signature = redSignature(redChecks([typecheckRun()]));
  const starts = [{ stage: "code-safety-net", attempt: 1, head: FIX.sha, signature }];

  assert.equal(sameRedStart(starts, { stage: "code-safety-net", head: FIX.sha, signature }), true);
  assert.equal(sameRedStart(starts, { stage: "code-safety-net", head: "other", signature }), false);
  assert.equal(sameRedStart(starts, { stage: "code-safety-net", head: FIX.sha, signature: "other" }), false);
  assert.equal(sameRedStart(undefined, { stage: "code-safety-net", head: FIX.sha, signature }), false);
});

test("a check-red stop is a futile rerun while nothing that feeds the stage changed since pb raised it", () => {
  const inputs = { task: "t", head: "h2", tree: "w", env: "e", build: "b", config: "c", guidance: "g" };
  const startedWith = { ...inputs, head: "h1" };

  assert.equal(futileRerun({ stopRecord: { code: "tests-red", inputs }, startedWith, now: inputs }).futile, true, "judged from the inputs at the stop, after pb's own mend moved HEAD");
  assert.equal(futileRerun({ stopRecord: { code: "tests-red", inputs }, startedWith, now: { ...inputs, head: "h3" } }).futile, false);
});

// ---------- the question ----------

test("the question names the check, its error, the commit and that it was pb's own", () => {
  const text = checkRedText({ checks: redChecks([typecheckRun()]), cause: redCause({ since: [FIX], pbCommits: [FIX.sha], checkpoints }) });

  assert.match(text, /`npm run typecheck` fails: .*TS2322/);
  assert.match(text, new RegExp(FIX.sha.slice(0, 7)));
  assert.match(text, /share the order fixture/);
  assert.match(text, /pb's own review fix/);
});

test("the question says when the commit was not pb's own, or when pb cannot name it", () => {
  const checks = redChecks([typecheckRun()]);

  assert.match(checkRedText({ checks, cause: redCause({ since: [FIX], pbCommits: [], checkpoints }) }), /not pb's own/);
  assert.match(checkRedText({ checks, cause: redCause({ since: null, pbCommits: [], checkpoints }) }), /cannot name the commit/);
  assert.match(checkRedText({ checks, cause: redCause({ since: [GREEN, FIX], pbCommits: [GREEN.sha, FIX.sha], checkpoints }) }), /one of the 2 commits .*all pb's own/);
});

test("many red checks are bounded: the first ones, then how many more", () => {
  const runs = Array.from({ length: 5 }, (_, i) => ({ runner: "lint", argv: ["check", String(i)], exitCode: 1, timedOut: false, excerpt: "bad" }));

  const text = checkRedText({ checks: redChecks(runs), cause: redCause({ since: null, pbCommits: [], checkpoints }) });

  assert.match(text, /and 3 more checks fail/);
  assert.doesNotMatch(text, /`check 4`/);
});

// ---------- where each check last passed ----------

test("a passing run records the HEAD it passed at; a step's narrow run moves only the whole checks a whole run named", () => {
  const narrowTest = { runner: "js", argv: ["node", "--test", "test/a.test.js"], exitCode: 0, timedOut: false };
  const passingCheck = { ...typecheckRun(), exitCode: 0 };
  const changedFilesLint = { runner: "lint", argv: ["eslint", "src/a.js"], exitCode: 0, timedOut: false };

  assert.deepEqual(withGreenChecks({}, [greenTestRun, typecheckRun()], "h1", { whole: true }), { js: "h1" });
  assert.deepEqual(withGreenChecks({ js: "h0", "lint npm run typecheck": "h0" }, [narrowTest, passingCheck, changedFilesLint], "h2", { whole: false }), { js: "h0", "lint npm run typecheck": "h2" });
});

test("a red lint with no fix_commands tells the build to propose them; with them, or a red test, it says nothing", () => {
  const lint = { runner: "lint", argv: ["eslint", "."], exitCode: 1, timedOut: false };
  const tests = { runner: "node", argv: [], exitCode: 1, timedOut: false };

  assert.match(fixProposal([lint], {}), /config propose test-config\.json fix_commands/);
  assert.equal(fixProposal([lint], { fix_commands: ["eslint --fix ."] }), "");
  assert.equal(fixProposal([tests], {}), "");
});
