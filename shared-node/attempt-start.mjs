// The one rule for stage attempts: every attempt starts from the last commit with a clean tree, and only committed cycle
// records carry over to it. The gate applies it when it starts an attempt (the session's Workflow call), so no verb has to
// guess what an earlier attempt left behind.
// - The tree: every change made during the run and still uncommitted (a refused try's code, a crashed step's edit, a change
//   no step listed) is put away, kept under the stage's next rollback ref (git diff HEAD <ref> shows it). The human's own
//   changes from before the run (tree.at, recorded at pb run open) are never touched, even when they changed again since.
// - The records: a test's RED, GREEN or covered record carries over only when it is done and its commit is still in the
//   branch (a RED that committed nothing carries over on its GREEN's commit while HEAD declares the test, and a GREEN
//   whose RED does not carry over goes with it: shared-node/cycle-route.mjs). Its selector and the human's answer about
//   it stay; every other count or mark an attempt kept starts again.
// Live cases it replaces: Task 115d2 (2026-12-05 to 12-07), where a refused GREEN's edits outlived pb stage fail, a test was
// recorded covered (no commit) on them, and later attempts tripped over both.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { branchOf, fileAtCommit } from "./checkpoint.mjs";
import { carriedRecordOf } from "./cycle-route.mjs";
import { declaredGenerators, isGeneratedOf } from "./generated-files.mjs";
import { mendResolvedUncommitted } from "./unit-end.mjs";
import { changedSince, dirtyOids, treeRecord } from "./leftovers.mjs";
import { MERGE_SETTLE, MergeInProgress, mergeInProgress, refuseMergeInProgress, rollbackUncommitted } from "./rollback.mjs";
import { deferQuestionsInUnit, unitIsOpen } from "./unit-files.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";
import { isDefinedIn } from "./test-names.mjs";

const inBranch = (root, sha) => spawnSync("git", ["merge-base", "--is-ancestor", sha, "HEAD"], { cwd: unitGitCwd(root), stdio: "ignore" }).status === 0;

// What the carry-over reads of the repo (shared-node/cycle-route.mjs carriedRecordOf): whether a commit is still in the
// branch, and whether HEAD's test file declares the test.
const repoFacts = (root) => ({
  inBranch: (sha) => inBranch(root, sha),
  testAtHead: ({ test_file: file, test_function: name }) => isDefinedIn(fileAtCommit(root, "HEAD", file) ?? "", name),
});

// The tests as the attempt starts: committed records carried over, and each dropped done record named in tests.healed, so a
// test already written stands on its committed test at its next RED and the report says why it was built again.
function carriedTests(root, tests, { stage, attempt, seq }) {
  if (tests?.perTest === undefined) return tests;
  const perTest = {};
  const healed = [];
  const facts = repoFacts(root);
  for (const [id, entry] of Object.entries(tests.perTest)) {
    const { record, dropped, why } = carriedRecordOf(entry ?? {}, facts);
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
  const put = putAwayRunChanges(root, ledger, { stage, attempt, key: `${stage} attempt ${attempt} start` });
  return { ...put, tests: carriedTests(root, ledger.tests, { stage, attempt, seq: ledger.seq + 1 }) };
}

// The ledger with the run's uncommitted changes put away (attemptPutAway's rule, never the human's from before the run),
// kept under the stage's next rollback ref and recorded as leftovers for { stage, attempt }: the attempt that starts on the
// clean tree. The caller writes it under its ledger lock.
export function putAwayRunChanges(root, ledger, { stage, attempt, key }) {
  refuseMergeHeld(root, { stage, task: ledger.task });
  const at = ledger.tree === undefined ? (treeRecord(dirtyOids(root)) ?? { at: null }).at : ledger.tree.at;
  const changed = at === null ? [] : changedSince(dirtyOids(root), at).filter((path) => !Object.hasOwn(at, path));
  const paths = attemptPutAway({ changed, isGenerated: isGeneratedOf(declaredGenerators(root)), mendPending: mendPendingIn(root) });
  const saved = paths.length === 0 ? null : rollbackUncommitted(root, { key, prefix: rollbackPrefix(root, stage), paths });
  return {
    ...ledger,
    ...(ledger.tree === undefined ? { tree: { at } } : {}),
    ...(saved === null ? {} : { leftovers: [...(ledger.leftovers ?? []), { stage, attempt, ref: saved.ref, paths, seq: ledger.seq + 1 }] }),
  };
}

// A merge in progress is never put away (rollback.mjs MergeInProgress): the start or stop is refused with the command that
// settles it, and the open unit gets a doubt pb decided, so the review and the draft show that a merge was found half done.
export function refuseMergeHeld(root, { stage, task } = {}) {
  try {
    refuseMergeInProgress(root);
  } catch (e) {
    if (e instanceof MergeInProgress) recordMergeDoubt(root, { stage, task });
    throw e;
  }
}

// The doubt for a merge found in progress, once per MERGE_HEAD. Never throws: the refusal is what matters.
export function recordMergeDoubt(root, { stage, task } = {}) {
  try {
    const sha = mergeInProgress(root);
    if (sha === null || !unitIsOpen(root)) return;
    const unit = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "unit.json"), "utf8"));
    const ambiguity = `A merge was in progress (MERGE_HEAD ${sha.slice(0, 12)}) when pb would have put the run's uncommitted changes away${stage ? ` for ${stage}` : ""}, so pb kept it and refused. Was that merge meant to come in?`;
    if ((unit.questions ?? []).some((q) => q.ambiguity === ambiguity)) return;
    const doubt = { step: "keeping a merge in progress", ambiguity, autoAnswer: `Kept: the merge is settled with ${MERGE_SETTLE}` };
    deferQuestionsInUnit(root, { gate: "G:task-end", task: String(task ?? "").split("\n\n")[0] || "between tasks", doubts: [doubt] });
  } catch {
    // the refusal stands without its doubt
  }
}

// A stage stopped mid-way (a stop, an interrupt, a session gone) leaves its step's edits uncommitted. When pb fails or takes
// over that stage (pb stage fail, pb human adopt, the night watch), it puts them away itself at once, for the attempt that
// reruns the stage, so no session finds a dirty tree of pb's own and asks the human what to do with it (live, an older pb:
// a fixer's half-done test edit). Nothing is lost: git diff HEAD <ref> shows it.
export const putAwayStopped = (root, ledger, { stage, attempt }) => putAwayRunChanges(root, ledger, { stage, attempt: attempt + 1, key: `${stage} attempt ${attempt} stopped` });

// What pb status says of the active attempt's clean start, or null when it put nothing away.
export function putAwayAtStart(ledger) {
  const entry = (ledger.leftovers ?? []).findLast(({ stage, attempt }) => stage === ledger.stage?.name && attempt === ledger.stage?.attempt);
  if (entry === undefined) return null;
  return `${entry.paths.join(", ")} ${entry.paths.length === 1 ? "was" : "were"} left uncommitted by the run, so this attempt put ${entry.paths.length === 1 ? "it" : "them"} away to start from the last commit: kept at ${entry.ref} (git diff HEAD ${entry.ref} shows ${entry.paths.length === 1 ? "it" : "them"}).`;
}
