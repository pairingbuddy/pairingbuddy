// The one rule for stage attempts: every attempt starts from the last commit with a clean tree, and only committed cycle
// records carry over to it. The gate applies it when it starts an attempt (the session's Workflow call), so no verb has to
// guess what an earlier attempt left behind.
// - The tree: every change made during the run and still uncommitted (a refused try's code, a crashed step's edit, a change
//   no step listed) is put away, kept under the stage's next rollback ref (git diff HEAD <ref> shows it). The human's own
//   changes from before the run (tree.at, recorded at pb run open) are never touched, even when they changed again since.
// - The records: a test's RED, GREEN or covered record carries over only when it is done and its commit is still in the
//   branch. Its selector and the human's answer about it stay; every other count or mark an attempt kept starts again.
// Live cases it replaces: Task 115d2 (2026-12-05 to 12-07), where a refused GREEN's edits outlived pb stage fail, a test was
// recorded covered (no commit) on them, and later attempts tripped over both.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { branchOf } from "./checkpoint.mjs";
import { declaredGenerators, isGeneratedOf } from "./generated-files.mjs";
import { mendResolvedUncommitted } from "./unit-end.mjs";
import { changedSince, dirtyOids, treeRecord } from "./leftovers.mjs";
import { rollbackUncommitted } from "./rollback.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

const CYCLE_STEPS = ["red", "green", "covered"];
// What a test's record keeps across attempts besides its committed steps: which test it is, and the human's answer.
const KEPT_FIELDS = ["selector", "humanAsked"];

const inBranch = (root, sha) => spawnSync("git", ["merge-base", "--is-ancestor", sha, "HEAD"], { cwd: unitGitCwd(root), stdio: "ignore" }).status === 0;

// Why a done cycle step does not carry over, or null when it does.
function voidStep(root, step) {
  if (typeof step.sha !== "string") return "it was recorded with no commit";
  return inBranch(root, step.sha) ? null : `its commit ${step.sha.slice(0, 12)} is no longer in the branch`;
}

// One test's record as the next attempt gets it, or null when nothing of it carries over, with why a done step did not.
function carriedRecord(root, entry) {
  const done = CYCLE_STEPS.filter((step) => entry[step]?.done === true);
  const why = done.map((step) => [step, voidStep(root, entry[step])]).filter(([, reason]) => reason !== null);
  const steps = done.filter((step) => !why.some(([voided]) => voided === step));
  const kept = KEPT_FIELDS.filter((field) => entry[field] !== undefined);
  const record = steps.length === 0 && !kept.includes("humanAsked") ? null : Object.fromEntries([...kept, ...steps].map((field) => [field, entry[field]]));
  return { record, dropped: why.map(([step]) => step), why: why.map(([step, reason]) => `its ${step === "covered" ? "covered" : step.toUpperCase()} record did not carry over to the attempt: ${reason}`).join("; ") };
}

// The tests as the attempt starts: committed records carried over, and each dropped done record named in tests.healed, so a
// test already written stands on its committed test at its next RED and the report says why it was built again.
function carriedTests(root, tests, { stage, attempt, seq }) {
  if (tests?.perTest === undefined) return tests;
  const perTest = {};
  const healed = [];
  for (const [id, entry] of Object.entries(tests.perTest)) {
    const { record, dropped, why } = carriedRecord(root, entry ?? {});
    if (record !== null) perTest[id] = record;
    if (dropped.length > 0) healed.push({ id, why, dropped, stage, attempt, seq });
  }
  return { ...tests, perTest, ...(healed.length === 0 ? {} : { healed: [...(tests.healed ?? []), ...healed] }) };
}

// The rollback refs of a stage live under the unit's own prefix, as every other pb rollback does.
const rollbackPrefix = (root, stage) => `refs/pairingbuddy/${branchOf(root) ?? "detached"}/rollback/${stage}/`;

// What the attempt's start puts away of the run's uncommitted changes. Never what pb's own commit of a Mend's resolution
// still takes (while that resolution is uncommitted, every change is the Mend's; the gate holds the start until pb commits
// it), and never a generator's outputs (git-config.json "generated") on their own: with no source edit beside them they
// are the generator's rebuild of what is committed (live, 2026-12-17: three rebuilt bundles the Mend's commit had missed
// were swept). Outputs that came with a refused try's source edit go with it, so the tree matches its sources again.
export function attemptPutAway({ changed, isGenerated = () => false, mendPending = false }) {
  if (mendPending) return [];
  return changed.some((path) => !isGenerated(path)) ? changed : [];
}

// A base merge's resolution is in the tree and not committed yet (unit-end.mjs mendResolvedUncommitted).
function mendPendingIn(root) {
  try {
    const unit = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "unit.json"), "utf8"));
    return mendResolvedUncommitted(root, unit).length > 0;
  } catch {
    return false;
  }
}

// The ledger as { stage, attempt } starts on a clean tree: the run's uncommitted changes put away (git, under the caller's
// ledger lock, so of two racing starts only the one that wins touches the tree) and the records carried over. The caller
// writes it, with the stage marked, in its one ledger write. A run whose ledger kept no tree record (too many dirty paths at
// pb run open) cannot tell its own changes from the human's, so nothing is put away there.
export function cleanAttemptLedger(root, ledger, { stage, attempt }) {
  const at = ledger.tree === undefined ? (treeRecord(dirtyOids(root)) ?? { at: null }).at : ledger.tree.at;
  const changed = at === null ? [] : changedSince(dirtyOids(root), at).filter((path) => !Object.hasOwn(at, path));
  const paths = attemptPutAway({ changed, isGenerated: isGeneratedOf(declaredGenerators(root)), mendPending: mendPendingIn(root) });
  const saved = paths.length === 0 ? null : rollbackUncommitted(root, { key: `${stage} attempt ${attempt} start`, prefix: rollbackPrefix(root, stage), paths });
  const seq = ledger.seq + 1;
  return {
    ...ledger,
    ...(ledger.tree === undefined ? { tree: { at } } : {}),
    tests: carriedTests(root, ledger.tests, { stage, attempt, seq }),
    ...(saved === null ? {} : { leftovers: [...(ledger.leftovers ?? []), { stage, attempt, ref: saved.ref, paths, seq }] }),
  };
}

// What pb status says of the active attempt's clean start, or null when it put nothing away.
export function putAwayAtStart(ledger) {
  const entry = (ledger.leftovers ?? []).findLast(({ stage, attempt }) => stage === ledger.stage?.name && attempt === ledger.stage?.attempt);
  if (entry === undefined) return null;
  return `${entry.paths.join(", ")} ${entry.paths.length === 1 ? "was" : "were"} left uncommitted by the run, so this attempt put ${entry.paths.length === 1 ? "it" : "them"} away to start from the last commit: kept at ${entry.ref} (git diff HEAD ${entry.ref} shows ${entry.paths.length === 1 ? "it" : "them"}).`;
}
