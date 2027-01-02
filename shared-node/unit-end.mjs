// The unit end's way on. A publish run nothing runs in (its draft done, approved or not) is where a unit waits to go out,
// and a unit can need more before it does: its base moved, the human answered a question, its plan gained a task, its full
// suite fails at HEAD, or HEAD moved past the approval. Each has one way on, named here for pb status --action, so it never
// names pb publish while publish would refuse (T11w, 2026-12-12: a Rework answer, a failed suite after a base merge and a
// stale approval, each with no way on). pb plan next and pb publish share the rules. Node built-ins and git only.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PARK, baselineBehind, conflictRoute, mendStep, mendsInRun, takesBaseFirst } from "./auto-route.mjs";
import { STALL_AFTER, stalled } from "./limits.mjs";
import { fullRunStanding, suiteAtHead, unitSuites } from "./full-suite.mjs";
import { gitOr, remainingFiles } from "./checkpoint.mjs";
import { conflictPublishHold, publishVoidReason } from "./gates.mjs";
import { liveFinalChecks, pendingFinalChecks, unitFinalChecks } from "./final-check-results.mjs";
import { realFinalChecks } from "./plan-checks.mjs";
import { declaredGenerators, generatorsOf, isGeneratedOf } from "./generated-files.mjs";
import { unitPlanStep, unitPlanTasks, withDeclaredBase } from "./next-unit.mjs";
import { FINAL_CHECK_CRITERION, answeredQuestions, pendingRework, settleVerb } from "./questions.mjs";
import { pbTypeLine } from "./stated-type.mjs";
import { publishTakeIn } from "./publish-take-in.mjs";
import { limitOf, nestedOf, timedOutText } from "./test-run.mjs";
import { failingBlock, failingTestIds } from "./handoffs.mjs";
import { pbCommand, taskDoneCommand } from "./verbs.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";
import { remoteOf } from "./git-files.mjs";
import { droppedHold, droppedText, restoreTask, restoreTitle } from "./dropped-base-work.mjs";
import { knownTaskTitles, nextTaskNumber } from "./task-numbers.mjs";
import { autoRunOf } from "./auto-mode.mjs";
import { rewrittenBranch } from "./approval-carry.mjs";
import { leftoverText } from "./rename-leftovers.mjs";
import { existingTaskFor } from "./task-once.mjs";
import { detectorKeyOf, firesFor } from "./detector-born.mjs";
import { ownRange, refShas } from "./unit.mjs";

const short = (sha) => String(sha).slice(0, 7);

// The ref a unit's base is read and taken in from: the trunk's remote ref; a stacked unit's branch, whichever of its refs
// holds the other (local first while the parent is parked), so a stale ref never reads as a dropped base.
export function baseRefOf(root, unit, base = unit.base) {
  const [first, other] = unit.stackedOn?.local === true ? [base, `${remoteOf(root)}/${base}`] : [`${remoteOf(root)}/${base}`, base];
  return unit.stackedOn && base === unit.base && gitOr(root, ["merge-base", "--is-ancestor", first, other]) !== null ? other : first;
}

// A range's merges: pb's own (refMerges) and those whose merged side (second parent) is on a base bring the base in; every
// other one ([sha, ...parents]) brings in something pb never saw.
export function mergesOf(root, range, bases, refMerges = []) {
  const merges = (gitOr(root, ["rev-list", "--merges", "--parents", ...range]) ?? "").split("\n").filter(Boolean).map((line) => line.split(" "));
  const bringsBase = ([sha, ...parents]) => refShas(refMerges).includes(sha) || (parents.length === 2 && bases.some((base) => typeof base === "string" && gitOr(root, ["merge-base", "--is-ancestor", parents[1], base]) !== null));
  return { baseMerges: merges.filter(bringsBase).map(([sha]) => sha).reverse(), foreignMerges: merges.filter((merge) => !bringsBase(merge)) };
}

// Progress rule 3's one answer to whether the unit's range is fit to publish (pb unit status, run open, publish): no merge
// of anything but its base, where the unit left it or as it stands. { merges, text } (lead: what did not happen), or null.
export function foreignMergeProblem(root, unit, lead) {
  const bases = [unit.baseSha, unit.fixBase, gitOr(root, ["rev-parse", "--verify", "--quiet", baseRefOf(root, unit)])];
  const merges = typeof unit.baseSha === "string" ? mergesOf(root, ownRange(unit.baseSha, unit.fixBase, unit.refMerges), bases, unit.refMerges).foreignMerges : [];
  return merges.length === 0 ? null : { merges, text: `the unit's range has a merge of something other than its base (${merges.map(([sha]) => sha).join(", ")}), so ${lead}. Run ${pbCommand("unit status")}: it takes the unit's own commits onto its base, and the merged work leaves the branch` };
}

// The base's tip as the last fetch left it is no longer where the unit left it (baseSha), whether it moved on or fell back
// (a declared unit dropped). Never fetched here: pb unit status fetches, and pb publish refuses a base it finds moved.
export function baseMoved(root, unit) {
  // A fix unit's baseSha is its PR's head; the base it last took in is fixBase (shared-node/unit-status.mjs fixStatus).
  const taken = unit?.fixOf ? unit.fixBase : unit?.baseSha;
  const tip = typeof unit?.base === "string" && typeof taken === "string" ? gitOr(root, ["rev-parse", "--verify", "--quiet", baseRefOf(root, unit)]) : null;
  return Boolean(tip) && tip !== taken;
}

// Whether publish takes the unit's moved base in first (publish-take-in.mjs publishTakeIn), read from git: whether the
// merge would conflict (git merge-tree), the files each side changed since their fork, and the unit's base merges that left
// a Mend. A stacked unit or a fix of a pull request always takes its base in: what it stacks on is part of it.
export function publishTakeInOf(root, unit, now = Date.now()) {
  if (unit?.stackedOn || unit?.fixOf || typeof unit?.base !== "string") return { take: true };
  const tip = gitOr(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remoteOf(root)}/${unit.base}`]);
  const fork = tip === null || tip === "" ? null : gitOr(root, ["merge-base", "HEAD", tip]);
  // A HEAD that holds the tip already (a merge made by hand) is no take-in: pb unit status records it and runs the suite.
  if (fork === null || fork === "" || fork === tip) return { take: true };
  const tree = spawnSync("git", ["merge-tree", "--write-tree", "--name-only", "--no-messages", "HEAD", tip], { cwd: unitGitCwd(root), stdio: "ignore" });
  const conflicts = tree.status === 0 ? false : tree.status === 1 ? true : null;
  const files = (from, to) => (gitOr(root, ["diff", "--name-only", from, to]) ?? "").split("\n").filter(Boolean);
  const baseMends = (Array.isArray(unit.mergeConflicts) ? unit.mergeConflicts : []).map(({ at }) => ({ at }));
  return publishTakeIn({ conflicts, baseFiles: files(fork, tip), unitFiles: files(fork, "HEAD"), baseMends, now });
}

// A moved base pb takes in on its own in a code run (base first): not one whose take-in would leave conflicts for another
// Mend past the cap (publish-take-in.mjs), so a Mend never opens on a merge of a base that moved again since the last one.
export const baseTakeInDue = (root, unit) => baseMoved(root, unit) && publishTakeInOf(root, unit).why !== "capped";


// A suite record's failing runs: a unit record keeps them (failing), a ledger's full run keeps every run (runs).
export function failingOf(suite) {
  if (Array.isArray(suite?.failing)) return suite.failing;
  return (suite?.runs ?? []).filter((run) => run.exitCode !== 0 || run.timedOut || run.ranNone === true).map((run) => ({ runner: run.runner, exitCode: run.exitCode ?? null, timedOut: run.timedOut === true, ...limitOf(run), durationMs: run.durationMs ?? null, failures: run.failures ?? [], ...nestedOf(run), excerpt: String(run.excerpt ?? "").slice(-1500) }));
}

// Every failing run was stopped at its limit: the suite did not finish, a hang on the code or a limit too low.
export const onlyTimedOut = (failing) => failing.length > 0 && failing.every((run) => run.timedOut === true);

const FAILURES_NAMED = 10;
export function failingText(failing) {
  return failing.map((run) => {
    if (run.timedOut) return `runner ${run.runner} ${timedOutText(run)}`;
    const tests = (run.failures ?? []).slice(0, FAILURES_NAMED);
    return `runner ${run.runner} exited ${run.exitCode}${tests.length > 0 ? `, failing ${tests.join(", ")}${(run.failures ?? []).length > FAILURES_NAMED ? " and more" : ""}` : ""}`;
  }).join("; ");
}

// The full suite failed at HEAD: { head, failing } for the task that makes it pass, else null. A runner stopped at its
// limit is a red suite like any: most often it hung on the code (2026-12-16), and the task says how to raise the limit
// when the runner only needs longer.
export function failedSuiteNeedingTask(unit, runSuite, head, headTree = null) {
  const suite = head === null ? null : suiteAtHead(unitSuites(unit, runSuite), head, headTree);
  if (suite === null || fullRunStanding(suite, head, headTree) === "green") return null;
  return { head, failing: failingOf(suite) };
}

// HEAD and its tree, which a suite on a reworded commit still stands for (full-suite.mjs fullRunStanding).
const headOf = (root) => ({ head: gitOr(root, ["rev-parse", "HEAD"]), headTree: gitOr(root, ["rev-parse", "HEAD^{tree}"]) });

// The pb config propose line that raises a runner's limit, for a run stopped at it: twice how long it ran.
export const higherLimitCommand = (run) => pbCommand(`config propose test-config.json runners.${run.runner}.timeout_seconds ${Math.max(60, Math.round((run.durationMs ?? 0) / 1000) * 2)} --reason 'the full suite needs longer than ${Math.round((run.durationMs ?? 0) / 1000)}s'`);

// The task pb plan next puts in the unit's plan when its full suite fails at HEAD: the k-th such task, its title, and its
// markdown, as a rework task from an answer is written (shared-node/questions.mjs reworkTask).
export function mendTask(unitName, k, { head, failing }) {
  const title = `Mend ${k} in ${String(unitName).replace(/\s+/g, " ").trim()}: the full suite fails at HEAD ${short(head)}`;
  const excerpt = failing.map((run) => run.excerpt).filter(Boolean).join("\n").split("\n").slice(-20).map((line) => `    ${line}`).join("\n");
  const handed = failingBlock(failingTestIds(failing));
  const text = [
    `- [ ] **${title}**`,
    "",
    "  **Goal:** Make the full suite pass at HEAD again. It failed there after the unit's tasks were done, so the unit cannot be published until it passes.",
    "",
    `  **What failed:** ${failingText(failing)}.`,
    ...failing.filter((run) => run.timedOut).map((run) => `\n  **Runner ${run.runner} did not finish:** a test that hangs on the changed code is the usual cause; mend that. Only if it passes when given longer, propose a higher limit with ${higherLimitCommand(run)} and show the human the line it gives them.`),
    ...(handed === "" ? [] : ["", ...handed.split("\n").map((line) => `  ${line}`)]),
    ...(excerpt === "" ? [] : ["", "  **Its output (the end):**", "", excerpt]),
    "",
    "",
    `  ${pbTypeLine("bug_fix", "a full suite that fails is a bug to fix")}`,
    "",
    "  **Acceptance criteria:**",
    `  - ${FINAL_CHECK_CRITERION}`,
    "",
  ].join("\n");
  return { title, text };
}

// The number of the unit's next Mend task: past every Mend in titles (its tasks in the plan, ticked or not) and in pb's
// records of the unit (task-numbers.mjs), so its title never repeats one already there.
export const nextMendNumber = (root, unit, titles) => nextTaskNumber("Mend", knownTaskTitles(root, unit, titles));

// ---------- conflicts a base merge left marked ----------
// A base merge or a restack git cannot settle is never left to the human (2026-12-12): pb merges with the conflicts
// marked in their files, commits that on the unit's local branch, and records them in unit.mergeConflicts as
// { sha, target, files }. The unit's next task resolves them, and pb publish refuses while any marker is left.

const CONFLICT_MARKER = /^(?:<<<<<<< |>>>>>>> )/m;

// In the tree, or with ref in that commit (a parked unit's branch, which is not checked out).
function stillMarked(root, file, ref = null) {
  if (ref !== null) return CONFLICT_MARKER.test(gitOr(root, ["show", `${ref}:${file}`]) ?? "");
  try {
    return CONFLICT_MARKER.test(readFileSync(join(root, file), "utf8"));
  } catch {
    return false;
  }
}

// A file one side deleted that the other changed (git's modify/delete conflict, "DU" or "UD"): git leaves the changed copy
// in the tree and no marker in it, so pb's merge commit kept that copy. It stays open for the Mend while it is still there,
// so neither side's deletion is undone silently (live, T12c1, 2026-12-17: the merge brought back hooks/solo-progress.mjs,
// which the unit had deleted; live, 2027-01: it kept two test files the base had deleted, and no Mend saw them).
function stillThere(root, file, ref = null) {
  if (ref !== null) return gitOr(root, ["cat-file", "-e", `${ref}:${file}`]) !== null;
  return existsSync(join(root, file));
}

// Whether a merge's file is still to mend: a marker in it, or the unit's deletion of it undone.
const stillOpen = (root, merge, file, ref = null) => stillMarked(root, file, ref) || ((merge.deleted ?? []).includes(file) && stillThere(root, file, ref));

// The files of `git status --porcelain` lines (XY path) one side deleted and the other changed in a stopped merge: "DU",
// deleted by us, and "UD", deleted by them. Pure.
export const deletedIn = (lines) => (lines ?? []).map((line) => /^(?:DU|UD) (.+)$/.exec(String(line))).filter((found) => found !== null).map((found) => found[1]);

// The files that hold a conflict marker at ref, or in the tree and git's unmerged paths with no ref: read from git, never
// from a record.
const MARKER_GREP = ["grep", "-l", "-E", "^(<<<<<<< |>>>>>>> )"];
const lines = (text) => (text ?? "").split("\n").filter(Boolean);
export function markedFilesAt(root, ref = null) {
  if (ref !== null) return lines(gitOr(root, [...MARKER_GREP, ref])).map((line) => line.slice(ref.length + 1));
  return [...new Set([...lines(gitOr(root, MARKER_GREP)), ...lines(gitOr(root, ["diff", "--name-only", "--diff-filter=U"]))])];
}

// Each recorded merge HEAD (or ref) still holds that left files open now, with only those files; [] when none is open.
// The files are read from the tree: every file marked now goes to the merge that left its markers on HEAD, the newest
// merge whose own commit marked it (else the newest whose record names it, else the newest merge), so an older merge
// whose file a newer merge marked again is never named for it (live, 2026-12-26, T9b: plan next named the Mend of the
// older merge 2eea606 with the one file of its record, while the newer merge 6acbc13 had left markers in six). A file the
// unit deleted that the base changed stays open for its merge while it is still there (its deletion undone, no marker).
// A merge HEAD lost (the branch was reset past it) is no longer the unit's.
export function conflictsLeft(root, unit, { ref = null } = {}) {
  const held = (Array.isArray(unit?.mergeConflicts) ? unit.mergeConflicts : []).filter(({ sha }) => typeof sha !== "string" || gitOr(root, ["merge-base", "--is-ancestor", sha, ref ?? "HEAD"]) !== null);
  if (held.length === 0) return [];
  const marked = markedFilesAt(root, ref);
  const newestFirst = [...held].reverse();
  const markedBy = new Map();
  const leftBy = (merge) => {
    if (typeof merge.sha !== "string") return merge.files ?? [];
    if (!markedBy.has(merge.sha)) markedBy.set(merge.sha, markedFilesAt(root, merge.sha));
    return markedBy.get(merge.sha);
  };
  const ownerOf = (file) => newestFirst.find((merge) => leftBy(merge).includes(file)) ?? newestFirst.find((merge) => (merge.files ?? []).includes(file)) ?? newestFirst[0];
  const owners = new Map(marked.map((file) => [file, ownerOf(file)]));
  return held
    .map((merge) => {
      const undone = (merge.deleted ?? []).filter((file) => !marked.includes(file) && stillThere(root, file, ref));
      const files = [...marked.filter((file) => owners.get(file) === merge), ...undone];
      return { ...merge, files, ...(Array.isArray(merge.deleted) ? { deleted: merge.deleted.filter((file) => files.includes(file)) } : {}) };
    })
    .filter((merge) => merge.files.length > 0);
}

export const conflictFilesLeft = (root, unit) => [...new Set(conflictsLeft(root, unit).flatMap(({ files }) => files))];

const conflictSuffix = (merge) => `left at ${short(merge.sha)}`;

// How every Mend resolves, said plainly wherever one is told (dropped-base-work.mjs: a merge that kept one whole side
// drops the other side's work, live 2026-12-24).
export const KEEP_BOTH_SIDES = "Keep both sides' intent: never resolve by taking one whole side (no `git checkout --ours` or `--theirs` of a whole file both sides changed, no merge made again with `-s ours`), and a file the unit did not change takes the base's version.";

// A merge that brings a file with the unit's own file's number (a decision record, a migration) is often settled by
// renumbering one of them: every reference to the old path goes with it (live, 2026-12-25: a renumbered record's test
// still opened the old path). pb refuses a step that leaves one (checkpoint.mjs assertNoRenameLeftovers).
export const RENAMES_CARRY = "A file the Mend renames or renumbers takes every reference to its old path with it: search the whole tree for the old file name and point each link, import and test that opens it by path at the new one. pb refuses a step that leaves one.";

// The task that resolves a merge's marked conflicts, as the suite's mend task is written. merge.renamed: the renames the
// merge brought whose old paths the tree still names (rename-leftovers.mjs), [{ from, to, lines }].
export function conflictMendTask(unitName, k, merge) {
  const title = `Mend ${k} in ${String(unitName).replace(/\s+/g, " ").trim()}: resolve the conflicts the merge of ${merge.target} ${conflictSuffix(merge)}`;
  const deleted = merge.deleted ?? [];
  const marked = (merge.files ?? []).filter((file) => !deleted.includes(file));
  const renamed = Array.isArray(merge.renamed) ? merge.renamed.filter(({ lines }) => Array.isArray(lines) && lines.length > 0) : [];
  const text = [
    `- [ ] **${title}**`,
    "",
    `  **Goal:** The merge of ${merge.target} into the unit (${short(merge.sha)}) left conflicts git could not settle, marked in their files. Resolve each one so the unit keeps both its own change and what ${merge.target} brought in. ${KEEP_BOTH_SIDES} ${RENAMES_CARRY}`,
    "",
    ...(marked.length === 0 ? [] : [`  **Files with conflict markers:** ${marked.join(", ")}.`, ""]),
    ...(deleted.length === 0 ? [] : [`  ${deletedText(merge.target, deleted)}`, ""]),
    ...(renamed.length === 0 ? [] : [`  **Files the merge renamed whose old paths are still named:** ${renamed.map(leftoverText).join("; ")}.`, ""]),
    "  **Acceptance criteria:**",
    ...(marked.length === 0 ? [] : ["  - No conflict marker (<<<<<<<, =======, >>>>>>>) is left in those files."]),
    ...(deleted.length === 0 ? [] : [`  - ${deleted.join(", ")} ${deleted.length === 1 ? "is" : "are"} deleted again, as one side had ${deleted.length === 1 ? "it" : "them"}.`]),
    ...(renamed.length === 0 ? [] : ["  - No line still names an old path the merge renamed: each points at its new one."]),
    `  - ${FINAL_CHECK_CRITERION}`,
    "",
  ].join("\n");
  return { title, text };
}

// What the mend is told of the files one side deleted that the other changed: the merge kept the changed copy, and the
// deletion stands; a change in them that is still needed goes where the deleting side moved that code.
export const deletedText = (target, deleted) => `**Files one side deleted that the other changed, in the merge of ${target}:** ${deleted.join(", ")}. git could not merge a deletion with a change, so the merge kept the changed copy. Delete ${deleted.length === 1 ? "it" : "them"} again, as that side did; if the change in ${deleted.length === 1 ? "it" : "them"} is still needed, carry it to where that side moved that code.`;

// The review of the files resolved by hand in the merges of the base (publish.mjs handResolved), which pb never reviewed:
// a Mend on the code mend route (its safety net only, with the code mend lenses), whose subject is those files as each
// merge left them against git's own merge of its two parents (cli/pb.mjs snapshot). One task covers every merge waiting
// on a review, its files listed under each merge, and a merge made while it is open joins it (its snapshot reads every
// unreviewed merge). Its findings take the normal fix path and the rework limits; once it ends, its merges are recorded as
// reviewed at the task's head (withMergeReviewed), and G:publish under auto passes as for any unit. Once per merge: a
// merge whose review stays in doubt goes out with that doubt named. A file pb resolved itself (pbResolved) is not one.
const SHA_LIST = "[0-9a-f]{7,40}(?:, [0-9a-f]{7,40})*";
const shortList = (merges) => merges.map(({ sha }) => short(sha)).join(", ");
const reviewSuffix = (merges) => `review the files resolved by hand in the ${merges.length === 1 ? "merge" : "merges"} at ${shortList(merges)}`;
const MERGE_REVIEW_TITLE = new RegExp(`^Mend \\d+ in .+: review the files resolved by hand in the merges? at (${SHA_LIST})$`);

// merges: the base merges the task reviews (one merge alone is taken as a list of one).
export function mergeReviewTask(unitName, k, merges) {
  const list = Array.isArray(merges) ? merges : [merges];
  const title = `Mend ${k} in ${String(unitName).replace(/\s+/g, " ").trim()}: ${reviewSuffix(list)}`;
  const which = list.length === 1 ? `The merge at ${short(list[0].sha)} brought the base into the unit, and these files were resolved by hand in it` : `The merges at ${shortList(list)} brought the base into the unit, and these files were resolved by hand in them`;
  const files = list.length === 1 ? [`  **Files resolved by hand:** ${(list[0].resolved ?? []).join(", ")}.`] : ["  **Files resolved by hand, by merge:**", ...list.map((merge) => `  - In the merge at ${short(merge.sha)}: ${(merge.resolved ?? []).join(", ")}.`)];
  const text = [
    `- [ ] **${title}**`,
    "",
    `  **Goal:** ${which}, which pb never reviewed. Review only them: each merge's result in each of its files against both its parents (its first parent is the unit's side, its second what the base brought in). Fix what the review finds. ${KEEP_BOTH_SIDES}`,
    "",
    ...files,
    "",
    "  **Acceptance criteria:**",
    "  - Each of those files keeps both sides' intent: no behaviour either parent gave it is dropped or changed by the merge.",
    "  - No conflict marker (<<<<<<<, =======, >>>>>>>) is left in those files.",
    `  - ${FINAL_CHECK_CRITERION}`,
    "",
  ].join("\n");
  return { title, text };
}

// Whether a task's title is the review of merges' files resolved by hand.
export const isMergeReviewTitle = (title) => MERGE_REVIEW_TITLE.test(String(title ?? "").split("\n\n")[0]);

// The base merges a review task names, of the unit's base merges, in the title's order ([] for any other task).
export function reviewedMergesOf(unit, title) {
  const found = MERGE_REVIEW_TITLE.exec(String(title ?? "").split("\n\n")[0]);
  if (found === null) return [];
  return found[1].split(", ").map((prefix) => (unit?.baseMerges ?? []).find(({ sha }) => String(sha).startsWith(prefix))).filter((merge) => merge !== undefined);
}

// Every base merge with files resolved by hand that no review covers and no task in `titles` (the unit's plan tasks, done
// or not, and its done tasks) names yet, in order. Once per merge: a review that ended in doubt is not run again.
export function mergesNeedingReview(unit, titles) {
  const named = new Set((titles ?? []).flatMap((title) => reviewedMergesOf(unit, title)));
  return (unit?.baseMerges ?? []).filter((merge) => merge.reviewed === undefined && (merge.resolved ?? []).length > 0 && !named.has(merge));
}

// The first of them (mergesNeedingReview), or null.
export const mergeNeedingReview = (unit, titles) => mergesNeedingReview(unit, titles)[0] ?? null;

// The unit with the merges a review task names recorded as reviewed at head, as pb task end records it, and those its
// review was given beyond its title (covered: their shas, as its snapshot wrote them); the unit as it was for any other
// task, or when lenses of its review could not see the files (unreviewed: their names): that review checked nothing, so
// G:publish still holds the merges' files for the human.
export function withMergeReviewed(unit, title, head, unreviewed = [], covered = []) {
  const named = reviewedMergesOf(unit, title);
  if (named.length === 0 || unreviewed.length > 0) return unit;
  const marked = (merge) => named.includes(merge) || (merge.reviewed === undefined && covered.includes(merge.sha));
  return { ...unit, baseMerges: unit.baseMerges.map((each) => (marked(each) ? { ...each, reviewed: { head } } : each)) };
}

// A Mend that resolved a merge's conflicts by hand reviewed that very resolution with its own safety net, against git's own
// merge of the two sides (cli/pb.mjs ownStart), as the review of files resolved by hand does: so its end records the
// merge reviewed, and no second Mend reviews the same files (live: one was added after every conflict Mend). Only when
// the merge commit is in the task's own commits (inTask: their shas), every file resolved by hand in it is in the review's
// subject (files), and the safety net saw its subject (a lens that said it could not review reviewed nothing). The unit
// as it was for any other task.
const MEND_TITLE = /^Mend \d+ in /;
export function withMendReviewedMerges(unit, { title, head, inTask = [], files = [], safetyNet } = {}) {
  const name = String(title ?? "").split("\n\n")[0];
  if (!MEND_TITLE.test(name) || isMergeReviewTitle(name) || safetyNet === undefined || safetyNet === null) return unit;
  if ((safetyNet.unreviewed ?? []).length > 0) return unit;
  const seen = (merge) => merge.reviewed === undefined && (merge.resolved ?? []).length > 0 && inTask.includes(merge.sha) && merge.resolved.every((file) => files.includes(file));
  if (!(unit?.baseMerges ?? []).some(seen)) return unit;
  return { ...unit, baseMerges: unit.baseMerges.map((merge) => (seen(merge) ? { ...merge, reviewed: { head } } : merge)) };
}

const CONFLICT_MEND_TITLE = /^Mend (\d+) in (.+): resolve the conflicts the merge of \S+ left at [0-9a-f]{7,40}$/;

// The Mend task for the merge whose conflicts are open now, when `title` is a conflict Mend naming another merge (an
// earlier one, since replaced); null when it names this one, names a merge still `open` (its markers are still there, so
// it is that merge's own task), or is no conflict Mend. Its number and unit stay.
export function freshMendTask(title, merge, { open = [] } = {}) {
  const found = CONFLICT_MEND_TITLE.exec(String(title ?? ""));
  if (found === null || [merge, ...open].some((each) => title.endsWith(conflictSuffix(each)))) return null;
  return conflictMendTask(found[2], Number(found[1]), merge);
}

// The light route for a Mend whose conflict is prose only (contracts/stages.json): the resolve step every code run has for
// marked conflicts (the session resolves them inside the run, pb commits that), then one final check, the full suite with
// lint and no marker left, and the sign-off. pb opens a run on it; intake never picks it.
export const LIGHT_MEND_TYPE = "conflict_mend";
const TEXT_FILE = /\.(md|markdown|txt|rst|adoc)$/i;

// Every file is prose: no build compiles it, and no test runner reads it as a test (isTestFile, from test-config.json).
export const textOnlyConflict = (files, isTestFile = () => false) => files.length > 0 && files.every((file) => TEXT_FILE.test(file) && !isTestFile(file));

// The code mend route (contracts/stages.json code_mend): a Mend whose conflict touches code or a test. The markers are
// resolved inside the run and committed by pb as on the light route; what is left is the safety net every code task ends
// on (its review of the resolution, which checks both sides' behaviour is kept, the docs and the full suite) and the
// sign-off. pb knows the type of the task it wrote, so no classifier is asked and G:type never asks the human (live,
// 2026-12-17: a code conflict's Mend was classified "refactoring, unsure: no test to write" and parked at G:type).
export const CODE_MEND_TYPE = "code_mend";

// The task type a code run opens with when its task is the Mend of the merge pending now: the light route when that
// merge's files are prose only, else the code mend route; null for any other task, whose intake decides the type.
// A conflict Mend with nothing left to resolve on the branch (nothingLeft: nothingToMend) takes the light route whatever
// merge it names: there is no edit to make, and its one final check (the full suite, lint, no marker) is what finishes it
// as done (live, 2026-12-17: unit 008's Mend named a merge resolved already, intake typed it a config change, and its config
// step "changed nothing" on attempt after attempt).
export function mendTaskType({ title, merge, isTestFile, nothingLeft = false }) {
  if (!CONFLICT_MEND_TITLE.test(String(title ?? ""))) return null;
  if (merge !== null && merge !== undefined && title.endsWith(conflictSuffix(merge))) return textOnlyConflict(merge.files ?? [], isTestFile) ? LIGHT_MEND_TYPE : CODE_MEND_TYPE;
  return nothingLeft ? LIGHT_MEND_TYPE : null;
}

// Whether a conflict Mend has nothing left to change: no tracked file holds a marker (markedFiles) and git has no unmerged
// path (unmerged). Pure.
export const nothingToMend = ({ markedFiles, unmerged }) => (markedFiles ?? []).length === 0 && (unmerged ?? []).length === 0;

// The same read from the tree: trackedMarkerFiles, and git's unmerged paths.
export const nothingToMendIn = (root) => nothingToMend({ markedFiles: trackedMarkerFiles(root), unmerged: (gitOr(root, ["diff", "--name-only", "--diff-filter=U"]) ?? "x").split("\n").filter(Boolean) });

// The same for a branch not checked out (a parked unit's ref): a commit has no unmerged path, so only its markers count.
export const nothingToMendAt = (root, ref) => nothingToMend({ markedFiles: (gitOr(root, ["grep", "-l", "-E", "^(<<<<<<< |>>>>>>> )", ref]) ?? "").split("\n").filter(Boolean), unmerged: [] });

// Whether a task's title is a conflict Mend's.
export const isConflictMendTitle = (title) => CONFLICT_MEND_TITLE.test(String(title ?? ""));

// A code run that only intake and G:type judged (intake done and nothing after it, no stage running) goes on along the
// Mend's pinned route: its type is set, a G:type question is taken away (pb answers it) and a G:type record goes. Null when
// the run is past that, or on that route already. A run opened before pb pinned Mend types waits at G:type this way.
export function pinnedRoute(ledger, type) {
  const done = (ledger?.stages ?? []).filter(({ status }) => status === "done" || status === "skipped").map(({ name }) => name);
  const judgedOnly = done.every((name) => name === "intake") && ledger?.stage?.status !== "active";
  if (type === null || ledger?.taskType === type || !judgedOnly) return null;
  const { "G:type": _answered, ...gates } = ledger.gates ?? {};
  return { ...ledger, taskType: type, gates, needsHuman: ledger.needsHuman?.gate === "G:type" ? null : (ledger.needsHuman ?? null) };
}

// The pinned route a code run takes now (pinnedRoute), or null: its task is the Mend of `merge`, the merge pending now,
// and only intake and G:type judged it. A type the task states (stated, from stated-type.mjs: the human's answer stands)
// and a run sent back on keep theirs.
export function mendRouteFor({ ledger, merge, isTestFile, stated = null, nothingLeft = false }) {
  if (ledger?.kind !== "code" || (ledger.sentBack ?? []).length > 0 || stated !== null) return null;
  const type = mendTaskType({ title: String(ledger.task ?? "").split("\n\n")[0], merge, isTestFile, nothingLeft });
  return type !== null && pinnedRoute(ledger, type) !== null ? type : null;
}

const SUITE_MEND_TITLE = /^Mend (\d+) in (.+): the full suite fails at HEAD ([0-9a-f]{7,40})$/;

// The same for the task that makes a red full suite pass: one naming another HEAD is written for the HEAD the suite fails
// at now ({ head, failing }), with that suite's failures; null when it names this HEAD or is no suite Mend.
export function freshSuiteMendTask(title, failed) {
  const found = SUITE_MEND_TITLE.exec(String(title ?? ""));
  if (found === null || found[3] === short(failed.head)) return null;
  return mendTask(found[2], Number(found[1]), failed);
}

// Whether a task's title is a red-suite Mend's.
export const isSuiteMendTitle = (title) => SUITE_MEND_TITLE.test(String(title ?? ""));

// Whether a run's task is one pb wrote to mend what a base merge left (its conflicts, a red suite, a review of files
// resolved by hand), or rides a Mend route: it brings no behaviour a failing test could be written for.
export function isMendRun({ task, taskType }) {
  if (taskType === CODE_MEND_TYPE || taskType === LIGHT_MEND_TYPE) return true;
  const title = String(task ?? "").split("\n\n")[0];
  return isConflictMendTitle(title) || isSuiteMendTitle(title) || isMergeReviewTitle(title);
}

// The red-suite Mend tasks the unit has done, one after another (tasks: { title, checked }).
export const suiteMendsDone = (tasks) => (tasks ?? []).filter(({ title, checked }) => checked && SUITE_MEND_TITLE.test(String(title ?? ""))).length;

// Whether the full suite still fails at HEAD after the unit's red-suite Mend tasks stalled (limits.mjs: each one that left
// it red made no progress): then no Mend is added, and the unit is the human's decision.
export function suiteMendsSpent(root, unit, runSuite) {
  const { head, headTree } = headOf(root);
  if (failedSuiteNeedingTask(unit, runSuite, head, headTree) === null) return false;
  return stalled(suiteMendsDone(tasksForConflicts(root, unit)));
}

// The merge whose conflicts need a task now: the first still marked that no task names, open or done, or null. `tasks`
// are the unit's tasks ({ title, checked }).
export const conflictNeedingTask = (root, unit, tasks) => mergeNeedingTask(conflictsLeft(root, unit), tasks);

// The same rule over the merges still marked: pure. One Mend per merge, ever (task-once.mjs): a merge still marked after
// its Mend is done is the human's (conflictsPastTasks).
export const mergeNeedingTask = (merges, tasks) => merges.find((merge) => existingTaskFor({ tasks }, { merge }) === null) ?? null;

// Conflicts still marked after the one Mend of their merge is done: the human's to resolve.
export function conflictsPastTasks(root, unit, tasks, { ref = null } = {}) {
  return conflictsLeft(root, unit, { ref }).filter((merge) => existingTaskFor({ tasks: tasks.filter(({ checked }) => checked) }, { merge }) !== null);
}

const FILES_LINE = /^\s*\*\*Files with conflict markers:\*\*.*$/m;
const filesLineOf = (text) => FILES_LINE.exec(String(text ?? ""))?.[0].trim() ?? "";

// The edits that keep the unit's conflict Mends still to do to what is marked now (open: conflictsLeft), as
// [{ title, text }] (text null: the task is retired from the plan). A Mend whose merge is open lists that merge's files
// marked now; one naming a merge with nothing left is written for an open merge no task names yet (its number kept),
// else retired: no Mend is left to run on markers already gone (live, 2026-12-26, T9b: Mend 3 ran for the merge 6acbc13
// after Mend 4 had resolved it). running: the title of the task a run is running, never retired. Pure.
export function mendTaskEdits(tasks, open, { running = null } = {}) {
  const edits = [];
  const current = tasks.map((task) => ({ ...task }));
  for (const task of current) {
    const found = CONFLICT_MEND_TITLE.exec(String(task.title ?? ""));
    if (task.checked || found === null) continue;
    const own = open.find((merge) => task.title.endsWith(conflictSuffix(merge)));
    const free = own === undefined ? open.find((merge) => existingTaskFor({ tasks: current }, { merge }) === null) : undefined;
    const fresh = own ?? free;
    if (fresh === undefined) {
      if (task.title !== running) edits.push({ title: task.title, text: null });
      continue;
    }
    const { title, text } = conflictMendTask(found[2], Number(found[1]), fresh);
    if (own === undefined || filesLineOf(text) !== filesLineOf(task.body)) edits.push({ title: task.title, text });
    task.title = title;
  }
  return edits;
}

// The tracked files that hold a conflict marker, whatever left it; [] when none does or git cannot tell.
export const trackedMarkerFiles = (root) => (gitOr(root, ["grep", "-l", "-E", "^(<<<<<<< |>>>>>>> )"]) ?? "").split("\n").filter(Boolean);

// Whether publish is held by conflicts (gates.mjs conflictPublishHold): null, or { files, merges, reason }.
export const conflictHold = (root, unit) => conflictPublishHold({ markedFiles: trackedMarkerFiles(root), pendingMerges: conflictsLeft(root, unit) });

// The unit's tasks as the conflict rules count them: its plan's boxes, or with no plan the tasks it has done.
export const tasksForConflicts = (root, unit) => (planNextOf(unit) === null ? (unit.tasks ?? []).map(({ title }) => ({ title: String(title ?? ""), checked: true })) : unitPlanTasks(root, unit));

// The way on while conflicts hold publish, for every path that would otherwise offer it; null when nothing holds it.
// With a plan, pb plan next adds the task that resolves them; with none, the session opens a code run for that task.
// The conflict route for the unit as it is (auto-route.mjs conflictRoute), or null when no conflict holds publish.
function conflictRouteOf(root, unit, inPublishRun) {
  const hold = conflictHold(root, unit);
  if (hold === null) return null;
  const tasks = tasksForConflicts(root, unit);
  return { hold, tasks, route: conflictRoute({ inPublishRun, hasPlan: planNextOf(unit) !== null, tried: conflictsPastTasks(root, unit, tasks).length > 0 ? STALL_AFTER : 0 }) };
}

// Whether a question a rework was settled from still stands: one no detector raised does, and one a detector raised while
// that detector still fires at HEAD (detector-born.mjs, pb gap 17).
const detectorLive = (root, unit) => {
  const fires = firesFor(root, unit);
  return (question) => {
    const key = detectorKeyOf(question);
    return key === null || fires(key);
  };
};

// The unit's own step before it publishes: the conflicts' route, else with no plan its pending rework's code run.
export function conflictMendAction(root, unit, { inPublishRun = false } = {}) {
  const found = conflictRouteOf(root, unit, inPublishRun);
  const rework = found === null && planNextOf(unit) === null ? pendingRework(unit, { live: detectorLive(root, unit) }) : null;
  if (rework !== null) return `The unit has a rework to run first, so it is not ready to publish. Open its code run with ${pbCommand("run open --kind code")}: pb takes that task from the unit's record ("${rework.description}"), so write no task.json for it.`;
  if (found === null) return null;
  const { hold, tasks, route } = found;
  const files = hold.files.join(", ");
  const planNext = planNextOf(unit);
  const lead = `The unit's merge of its base left conflicts marked in ${files}`;
  if (route.do === PARK) return `${lead}, after the tasks that tried to resolve them made no progress, so the unit is not ready to publish and the human decides. Tell the human in plain words and end the turn; once the markers are gone, run ${pbCommand("status --action")} again.`;
  if (route.do === "plan-next") return `${lead}, so the unit is not ready to publish. Run ${planNext}: it adds a task to the unit that resolves them${inPublishRun ? ", ends this publish run" : ""} and names that task; open its run as it says.`;
  if (route.do === "unit-status") return `${lead}, so the unit is not ready to publish. Run ${pbCommand("unit status")}: it ends this publish run (pb's own: nothing was pushed) and names the task that resolves them; open its run as it says.`;
  // The merge the unit's record names (conflictMendStep: the pending one), else the newest still marked: an older one whose
  // files the newest marked again was resolved once already.
  // Its files are the ones marked now (conflictsLeft), never only its record's.
  const pending = pendingMendMerge(root, unit);
  const merge = (pending === null ? undefined : hold.merges.find(({ sha }) => sha === pending.sha)) ?? pending ?? hold.merges.at(-1);
  if (merge === undefined) return `${lead}, so the unit is not ready to publish. Open a code run for the task that resolves the conflict markers in ${files} with ${pbCommand("run open --kind code")}. ${MEND_CONTEXT}`;
  const task = conflictMendTask(unit.unit ?? unit.branch, nextMendNumber(root, unit, tasks.map(({ title }) => title)), merge).title;
  return `${lead}, so the unit is not ready to publish. Open a code run for the task that resolves them with ${pbCommand("run open --kind code")}: pb takes that task from the unit's record ("${task}"), so write no task.json for it. ${MEND_CONTEXT}`;
}

const openUnitOf = (root) => {
  try {
    return withDeclaredBase(root, JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "unit.json"), "utf8")));
  } catch {
    return null;
  }
};

// In a publish run, a base to take in or its conflicts left marked come before anything about publishing, the G:publish
// question included: the session is never pointed at publish while either is pending. Null when neither is.
// Whether pb itself moves the unit on before any publish wait: its base to take in, or conflicts with a task still to try.
export function baseTakeInMoves(root) {
  const unit = openUnitOf(root);
  if (unit === null) return false;
  // Conflicts still marked come first: no base is taken in on top of them (auto-route.mjs conflictsFirst).
  const found = conflictRouteOf(root, unit, true);
  if (found !== null) return found.route.do !== PARK;
  return baseToTakeIn(root, unit);
}

// A moved base publish takes in first: only one it must (publishTakeInOf), so a base that moves several times an hour
// does not send the unit back for a merge, a suite and a Mend before every publish.
const baseToTakeIn = (root, unit) => baseMoved(root, unit) && publishTakeInOf(root, unit).take;

// A held unit taken up because its base moved since its hold (parked.mjs heldBaseLift) takes that base in first: pb unit
// switch records the request on the unit (heldBase), and pb unit status answers it, whatever it finds. The step, or null.
export const heldBaseRoute = (unit) => (unit?.heldBase === undefined ? null : `${typeof unit.heldBase.why === "string" ? `The unit waited: ${unit.heldBase.why}, so pb takes its base ${unit.base} in before anything else.` : `The unit was held, and its base ${unit.base} moved past the tip its hold was set on, which may bring what it waited for, so pb takes that base in before anything else.`} Run ${pbCommand("unit status")}: it brings the base in when nothing stands in the way (any conflicts are left marked for a task that resolves them, and anything that holds the base back is said). Then run ${pbCommand("status --action")} again.`);

export function baseTakeInRoute(root) {
  const unit = openUnitOf(root);
  if (unit === null) return null;
  const conflicts = conflictMendAction(root, unit, { inPublishRun: true });
  if (conflicts !== null) return conflicts;
  const dropped = droppedMergeRoute(root, unit);
  if (dropped !== null) return dropped;
  const held = heldBaseRoute(unit);
  if (held !== null) return held;
  if (baseToTakeIn(root, unit)) return `The unit's base ${unit.base} has moved on since the unit last took it in, so the unit is not ready to publish. Run ${pbCommand("unit status")}: it brings the base in when nothing stands in the way, runs the full suite and records it. Then run ${pbCommand("status --action")} again.`;
  return null;
}

// A merge on the unit's line that dropped the base's work (dropped-base-work.mjs) comes before any stage, tick or publish:
// pb unit status settles it (rolls an unpushed one back and takes the base in again under auto, or adds the task that
// brings the work back) or names the stop. Null when there is none.
// A unit with no plan (one opened from its pull request) brings the work back through a task of its own record (restoreStep),
// as its Mends run: with pb's own publish run open, pb unit status ends that run and names it. The run of that very task
// (ledger: the open run's) is never held by the merge it repairs.
export function droppedMergeRoute(root, unit, ledger = openLedgerOf(root)) {
  const hold = droppedHoldAt(root, unit);
  if (hold === null || isRestoreRun(ledger, hold)) return null;
  const { merge } = hold;
  const lead = `The unit's branch holds a merge that dropped the base's work: ${droppedText(merge)}. Nothing builds on it, is ticked or is published until it is settled.`;
  const step = restoreStepOf(unit, hold);
  if (step !== null && ledger === null) return `${lead} It is pushed or later commits stand on it, so it is never rewritten, and the unit has no plan: its own next task brings the work back. Open its code run with ${pbCommand("run open --kind code")}: pb takes that task from the unit's record ("${step.description}"), so write no task.json for it.`;
  if (step !== null && ledger?.kind === "publish") return `${lead} It is pushed or later commits stand on it, so it is never rewritten, and the unit has no plan: its own next task brings the work back. Run ${pbCommand("unit status")}: it ends this publish run (pb's own: nothing was pushed) and names that task ("${step.description}"); open its run as it says.`;
  return `${lead} Run ${pbCommand("unit status")}: under auto it rolls an unpushed merge back and takes the base in again, it adds the task that brings the work back to a merge it must not rewrite, and otherwise it names the stop for the human. Then run ${pbCommand("status --action")} again.`;
}

// The first merge on the unit's line that dropped base work still dropped at HEAD, or null: { merge, pushed, rollback,
// reason }. rollback: unpushed, and HEAD itself, so nothing stands on it. One reading for every verb and route: the
// generators are read from git-config.json without writing it, unless the caller has its settings (gitConfig).
export function droppedHoldAt(root, unit, gitConfig = null) {
  const isGenerated = isGeneratedOf(gitConfig === null ? declaredGenerators(root) : generatorsOf(gitConfig));
  const hold = droppedHold(root, unit, { remote: gitConfig?.remote ?? remoteOf(root), isGenerated });
  return hold === null ? null : { ...hold, reason: droppedText(hold.merge) };
}

// What fixes the hold, in plain words. A unit with no plan runs the task from its own record (restoreStep), as its Mends
// run; once that task ran and the work is still dropped, the human brings it back.
export function droppedRemedy(unit, hold) {
  const { merge, pushed, rollback } = hold;
  const parent = merge.firstParent.slice(0, 12);
  if (rollback) return `The merge is not pushed and nothing stands on it, so the remedy is to roll the branch back to its first parent ${parent} and take the base in again: pb does that itself in auto mode; here the human decides, with \`git reset --keep ${parent}\` and then ${pbCommand("unit status")}`;
  const why = pushed ? "The merge is pushed" : "Later commits stand on the merge";
  const task = `"${restoreTitle(merge)}"`;
  if (restoreRan(unit, hold)) return `${why}, so pb never rewrites or force-pushes it, and the unit's own task ${task} already ran with the work still dropped: the human brings it back in a commit on top (each file listed takes the base's version at ${merge.base.slice(0, 12)}), or settles that nothing is to restore`;
  if (typeof unit?.plan === "string" && unit.plan !== "") return `${why}, so pb never rewrites or force-pushes it: the unit's next task, ${task}, brings the base's work back in a commit on top. Run ${pbCommand(`plan next ${unit.plan}`)}`;
  if (restoreStepOf(unit, hold) !== null) return `${why}, so pb never rewrites or force-pushes it: the unit has no plan, so its own next task, ${task}, brings the base's work back in a commit on top. ${restoreNext(task)}`;
  return `${why}, so pb never rewrites or force-pushes it, and the unit has no plan to hold the task ${task}: the human brings the work back in a commit on top (each file listed takes the base's version at ${merge.base.slice(0, 12)})`;
}

export const restoreNext = (task) => `Open its code run with ${pbCommand("run open --kind code")}: pb takes that task from the unit's record (${task}), so write no task.json for it.`;

// Whether the open run (its ledger) is the run of the task that brings back the work the held merge dropped.
export const isRestoreRun = (ledger, hold) => hold !== null && ledger?.kind === "code" && runTitleOf(ledger) === restoreTitle(hold.merge);

// Whether the open run is the restore run of a merge that still holds the unit: its base waits for the restore commit, as
// no base is taken in on top of a merge that dropped the base's work (live, 2026-12-26: the base first named pb unit status,
// which held on that merge and named the run already open).
export const restoreRunOpen = (root, unit, ledger = openLedgerOf(root)) => isRestoreRun(ledger, droppedHoldAt(root, unit));

// The task that brings back the base's work a merge dropped, for a unit with no plan: its own next step, run from its record
// as a run's task ({ description, context }), once per merge. Null with a plan (the plan holds it), for a merge pb may roll
// back, or once a task of that title ran: the stop is then the human's, never the same task again.
export function restoreStep(root, unit) {
  return restoreStepOf(unit, droppedHoldAt(root, unit));
}

export function restoreStepOf(unit, hold) {
  if (hold === null || hold.rollback || planNextOf(unit) !== null || restoreRan(unit, hold)) return null;
  const { title, context } = restoreTask(hold.merge);
  return { description: title, context };
}

// Whether the task that brings back the held merge's dropped work already ran on the unit (its record), plan or not: one
// restore task per merge, ever (task-once.mjs). After it, a merge still dropped is the human's stop.
export const restoreRan = (unit, hold) => hold !== null && existingTaskFor({ tasks: unit?.tasks ?? [] }, { restore: hold.merge }) !== null;

// The verdict a restore run's own end records (pb task end), once the detector ran again at HEAD: null when the open run is
// no restore run of the held merge, or nothing holds the unit. The run is never refused naming itself: it ends, and with
// the merge still found, the stop is the human's (restoreRan). commits: the run's own.
export function restoreVerdict(ledger, hold, commits = ledger?.commits ?? []) {
  if (!isRestoreRun(ledger, hold)) return null;
  return { merge: hold.merge.sha, verdict: commits.length === 0 ? "nothing to restore" : "restore incomplete", stillDropped: true };
}

// The open run's task title: its plan task's, else the first paragraph of its task.
const runTitleOf = (ledger) => (typeof ledger?.plan?.title === "string" && ledger.plan.title !== "" ? ledger.plan.title : String(ledger?.task ?? "").split("\n\n")[0].trim());

const openLedgerOf = (root) => {
  try {
    return JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
  } catch {
    return null;
  }
};

// The open run as the base-first rule reads it (auto-route.mjs baseHold), from its ledger; null with no ledger.
export const runForBase = (ledger) => (ledger === null || ledger === undefined ? null : {
  kind: ledger.kind,
  stageActive: ledger.stage?.status === "active",
  stageName: ledger.stage?.name ?? "",
  commits: Array.isArray(ledger.commits) ? ledger.commits.length : 0,
});

// Base first: in a code run whose task has no commit of its own yet, a moved base comes in before the next stage, so the
// task never builds and runs its suites on old code (live, 2026-12-15: hours per review on a branch far behind its base).
// Null when nothing is to take in.
export function baseFirstRoute(root, ledger) {
  const unit = openUnitOf(root);
  if (unit === null) return null;
  const inRun = takenInRoute(root, ledger, unit);
  if (inRun !== null) return inRun;
  const dropped = ledger?.stage?.status === "active" ? null : droppedMergeRoute(root, unit, ledger ?? null);
  if (dropped !== null) return dropped;
  if (restoreRunOpen(root, unit, ledger ?? null)) return null;
  const held = heldBaseRoute(unit);
  if (held !== null) return held;
  const clean = () => {
    try {
      return remainingFiles(root).length === 0;
    } catch {
      return false;
    }
  };
  if (!takesBaseFirst({ run: runForBase(ledger), baseMoved: () => baseTakeInDue(root, unit), treeClean: clean })) return null;
  return `The unit's base ${unit.base} has moved on since the unit last took it in, and this task has no commit of its own yet, so pb takes the base in before the next stage: the task then builds and runs its suites on the base as it is now. Run ${pbCommand("unit status")}: it brings the base in (any conflicts are left marked for a task that resolves them). Then run ${pbCommand("status --action")} again.`;
}

// In a code run, conflicts a base merge left marked are mended inside the run (auto-route.mjs conflictRunStep), the mend's
// commits are recorded as the run's, and a baseline older than the merge is recorded again, all before the next stage.
// Null when none is due.
function takenInRoute(root, ledger, unit) {
  const run = runForBase(ledger);
  if (run?.kind !== "code" || run.stageActive) return null;
  const marked = conflictFilesLeft(root, unit);
  const again = `run ${pbCommand("unit status")}: it commits the resolution if it is not committed yet (pb makes that commit itself, as the run's agents cannot commit), records it as this task's commit and the task's baseline again on the merged code, and only then looks at the base. Then run ${pbCommand("status --action")} again.`;
  if (mendsInRun({ run, marked })) {
    const deleted = conflictsLeft(root, unit).flatMap((merge) => (merge.deleted ?? []).map((file) => ({ file, target: merge.target })));
    const told = deleted.length === 0 ? "" : ` ${deletedText(deleted[0].target, [...new Set(deleted.map(({ file }) => file))])}`;
    return `The base merged into this task's branch left conflicts marked in ${marked.join(", ")}. Mend them inside this run before its next stage: resolve every marker, keeping both the task's change and what the base brought in. ${KEEP_BOTH_SIDES}${told} Then ${again}`;
  }
  if (marked.length > 0) return null;
  const step = mendStep({ marked, resolvedUncommitted: [...mendResolvedUncommitted(root, unit), ...mendOutputsUncommitted(root, unit)], unrecorded: mendCommitsOf(root, ledger, unit) });
  if (step === "commit") return `The base merge's conflicts are resolved and not committed yet. Before the next stage, ${again}`;
  if (step === "record") return `The base merge's conflicts are mended and committed, and the run has not recorded that commit yet. Before the next stage, ${again}`;
  if (!baselineBehindMerge(root, ledger, unit)) return null;
  return `The task's baseline was recorded before the base was merged into its branch, so its checks would compare against the old suite. Before the next stage, ${again}`;
}

// The commits a code run made outside its stages to mend a base merge's conflicts: on HEAD's first-parent line past the
// newest conflict merge HEAD holds, recorded nowhere yet (not the run's, the unit's, nor a base merge). [] when none, and
// once a task has ended past that merge (its mend is recorded, and later commits are someone else's).
export function mendCommitsOf(root, ledger, unit) {
  const newest = pendingMendMerge(root, unit);
  if (newest === null) return [];
  const merges = (unit.mergeConflicts ?? []).map(({ sha }) => sha);
  const known = new Set([...(ledger?.commits ?? []), ...(unit.commits ?? []), ...(unit.humanCommits ?? []), ...(unit.baseMerges ?? []).map(({ sha }) => sha), ...merges]);
  return (gitOr(root, ["rev-list", "--reverse", "--first-parent", `${newest.sha}..HEAD`]) ?? "").split("\n").filter((sha) => sha !== "" && !known.has(sha));
}

// The files of the pending conflict merge that hold no marker any more and differ from HEAD: a resolution not committed yet.
export function mendResolvedUncommitted(root, unit) {
  const merge = pendingMendMerge(root, unit);
  const files = (merge?.files ?? []).filter((file) => merge !== null && !stillOpen(root, merge, file));
  if (files.length === 0) return [];
  const changed = (gitOr(root, ["diff", "--name-only", "HEAD", "--", ...files]) ?? "").split("\n").filter(Boolean);
  return files.filter((file) => changed.includes(file));
}

// The generated outputs (git-config.json "generated") changed in the tree while a conflict merge's mend is pending: pb's
// mend commit takes them, so a rebuild after the resolution was committed is never left in the tree.
export function mendOutputsUncommitted(root, unit) {
  if (pendingMendMerge(root, unit) === null) return [];
  const generators = declaredGenerators(root);
  if (generators.length === 0) return [];
  try {
    return remainingFiles(root).filter(isGeneratedOf(generators));
  } catch {
    return [];
  }
}

const holdsIn = (root) => (sha, of) => gitOr(root, ["merge-base", "--is-ancestor", sha, of]) !== null;

// The newest conflict merge HEAD holds that no ended task covers yet: its mend is the unit's next step until a task ends
// past it, marked or not. Null when there is none. ref reads another commit for HEAD: a parked unit's branch.
export function pendingMendMerge(root, unit, { ref = "HEAD" } = {}) {
  const holds = holdsIn(root);
  const newest = (unit?.mergeConflicts ?? []).filter(({ sha }) => typeof sha === "string" && holds(sha, ref)).at(-1);
  const lastTaskHead = unit?.tasks?.at(-1)?.headSha;
  if (newest === undefined || (typeof lastTaskHead === "string" && holds(newest.sha, lastTaskHead))) return null;
  return newest;
}

export const MEND_CONTEXT = `Keep both the unit's change and what the base brought in, and leave no marker. ${KEEP_BOTH_SIDES} ${RENAMES_CARRY} ${FINAL_CHECK_CRITERION}`;

// A unit's pb-named next step with no plan to hold it: the Mend of its pending conflict merge, else its settled rework no
// task has run yet, as a run's task ({ description, context }), or null. A plan unit's are tasks in its plan.
export function conflictMendStep(root, unit) {
  if (unit === null || planNextOf(unit) !== null) return null;
  const pending = pendingMendMerge(root, unit);
  const titles = (unit.tasks ?? []).map(({ title }) => String(title ?? ""));
  // One Mend per merge, ever (task-once.mjs), and it lists the files marked now.
  if (pending === null || existingTaskFor({ tasks: titles.map((title) => ({ title })) }, { merge: pending }) !== null) return restoreStep(root, unit) ?? pendingRework(unit, { live: detectorLive(root, unit) });
  const merge = conflictsLeft(root, unit).find(({ sha }) => sha === pending.sha) ?? pending;
  return { description: conflictMendTask(unit.unit ?? unit.branch, nextMendNumber(root, unit, titles), merge).title, context: MEND_CONTEXT };
}

// Whether the task's baseline predates a base merge HEAD holds (auto-route.mjs baselineBehind).
export function baselineBehindMerge(root, ledger, unit) {
  const holds = (sha, of) => gitOr(root, ["merge-base", "--is-ancestor", sha, of]) !== null;
  const merges = [...(unit.baseMerges ?? []), ...(unit.mergeConflicts ?? [])].map(({ sha }) => sha).filter((sha) => typeof sha === "string" && holds(sha, "HEAD"));
  return baselineBehind({ baselineHead: ledger?.tests?.baseline?.head, merges, holds });
}

const planNextOf = (unit) => (typeof unit?.plan === "string" && unit.plan !== "" ? pbCommand(`plan next ${unit.plan}`) : null);

// The titles a merge review is told apart by (mergesNeedingReview): the unit's plan tasks, done or not, and its done tasks.
function reviewTitles(root, unit) {
  let planned = [];
  try {
    planned = unitPlanTasks(root, unit).map(({ title }) => title);
  } catch {
    planned = [];
  }
  return [...planned, ...(unit?.tasks ?? []).map(({ title }) => String(title ?? ""))];
}

// Whether pb reviews the unit's files resolved by hand now (unit-end.mjs mergeReviewTask), in place of a G:publish wait:
// under auto, or once the human picked the review at G:publish (ledger mergeReview), in a unit whose plan holds the task.
// ledger: the publish run's, or null with none open (auto: the session's verdict then). The merges the one review task
// covers (mergesNeedingReview), or null when none is due.
export function mergeReviewDue(root, unit, ledger, auto = autoRunOf(ledger)) {
  if (planNextOf(unit) === null || (!auto && ledger?.mergeReview === undefined) || rewrittenBranch(root, unit) !== null) return null;
  const merges = mergesNeedingReview(unit, reviewTitles(root, unit));
  return merges.length === 0 ? null : merges;
}

// The way on in a publish run while the review is due (mergeReviewDue), or null: pb plan next adds the task that reviews
// the files resolved by hand, ends the publish run and names it.
export function mergeReviewRoute(root, ledger) {
  const unit = openUnitOf(root);
  const merges = unit === null ? null : mergeReviewDue(root, unit, ledger);
  if (merges === null) return null;
  const which = merges.map((merge) => `${merges.length === 1 ? "" : `at ${short(merge.sha)} `}in ${merge.resolved.join(", ")}`).join("; ");
  const what = merges.length === 1 ? `The unit's merge of its base at ${short(merges[0].sha)} has files resolved by hand ${which}` : `The unit's merges of its base have files resolved by hand (${which})`;
  return `${what}, which pb never reviewed, so the unit is not ready to publish. Run ${planNextOf(unit)}: it adds one task to the unit that reviews just those files against both sides of each merge (its findings go through the normal fix path), ends this publish run and names that task; open its run as it says. Then run ${pbCommand("status --action")} again.`;
}

// What the session does next in a publish run nothing runs in, when the unit is not ready to go out; null when it is, and
// pb publish (or the gate before it) is the step. Never names a verb that would refuse on this state.
export function unitEndRoute(root, ledger) {
  const unit = openUnitOf(root);
  if (unit === null) return null;
  const planNext = planNextOf(unit);
  const takeIn = baseTakeInRoute(root);
  if (takeIn !== null) return takeIn;
  const answered = answeredQuestions(unit);
  if (answered.length > 0) {
    const how = planNext === null ? `settle each: ${answered.map((question) => pbCommand(`question settle ${question.n} --${settleVerb(question) ?? "keep"}`)).join("; ")}` : `run ${planNext}: it lists the answers to settle (${pbCommand("question settle <n> --rework")} when the answer means work already done must change, else --keep), and once they are settled it ends this publish run and names the next task, if there is one`;
    return `The human answered ${answered.length === 1 ? "a question" : `${answered.length} questions`} set aside for them, and pb never publishes past an answer: ${how}. Then run ${pbCommand("status --action")} again.`;
  }
  const step = unitPlanStep(root, unit);
  if (step?.stop?.reason === "human") return `The unit's next task, "${step.stop.title}", is a human task: only a person does it, so the unit is not ready to publish. Tell the human in plain words to do it, then pick ${taskDoneCommand(root, unit.plan, step.stop.title)}, and end the turn; once they have, run ${pbCommand("status --action")} again.`;
  if (step?.next != null && planNext !== null) return `The unit's plan has a task left, "${step.next.title}", so the unit is not ready to publish. Run ${planNext}: it ends this publish run (a new one drafts the pull request once the unit is done) and names the task, then open its run as it says.`;
  const { head, headTree } = headOf(root);
  const failed = failedSuiteNeedingTask(unit, ledger.tests?.full, head, headTree);
  if (failed !== null) {
    const { failing } = failed;
    if (planNext !== null && suiteMendsSpent(root, unit, ledger.tests?.full)) return `The full suite still fails at HEAD ${short(head)} after its Mend tasks made no progress, so pb adds no further Mend: ${failingText(failing)}. Run ${pbCommand("unit park")}: it sets the unit aside with nothing pushed, and the human answers it from /pb-questions. Then run ${pbCommand("status --action")} and go on.`;
    if (planNext !== null) return `The full suite failed at HEAD ${short(head)}: ${failingText(failing)}. Run ${planNext}: it adds a task to the unit that makes the suite pass, ends this publish run and names that task; open its run as it says.`;
    if (onlyTimedOut(failing)) {
      return `The full suite at HEAD ${short(head)} did not finish: ${failingText(failing)}. A test that hangs on the code is the usual cause: find and mend it, then run ${pbCommand("test --full")}. Only if the suite passes when given longer, propose a higher limit with ${higherLimitCommand(failing[0])}, show the human the line it gives them to apply, and once they have, run ${pbCommand("test --full")}, then ${pbCommand("status --action")} again.`;
    }
  }
  const review = mergeReviewRoute(root, ledger);
  if (review !== null) return review;
  const checks = pendingFinalChecks(realFinalChecks(liveFinalChecks(unitFinalChecks(unit))), ledger).length;
  if (checks > 0) return `The unit's tasks named ${checks === 1 ? "a final check" : `${checks} final checks`} no test covers, which go before the draft. Run ${pbCommand("final-check run")}: pb runs each it can and records its result for the draft; one that needs a person goes in the draft's How to test locally. Ask the human nothing about them. Then run ${pbCommand("status --action")} again.`;
  let stale = null;
  try {
    stale = publishVoidReason(ledger, root);
  } catch {
    stale = null;
  }
  if (stale !== null) return `${PUBLISH_GATE_NAME}'s approval no longer stands: ${stale}. Run ${pbCommand("gate eval")}: it asks the human again.`;
  return null;
}

const PUBLISH_GATE_NAME = "G:publish";

// A publish run's own files beside run/task: what pb plan next removes with the run when the unit outgrows it, so the next
// publish run drafts and asks afresh.
export const PUBLISH_RUN_FILES = ["pr-body.md", "pr-lint.json", "question.md", "human-wait.json"];
