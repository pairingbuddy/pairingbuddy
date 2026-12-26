// A merge that takes the moved base into a unit's branch (a base take-in, a restack, a Mend that redid the merge) names the
// base as its second parent. One that keeps none of the base's changes, as if every file took the unit's side, still reads
// as a take-in done, and once pushed it reverts the base's work (live, 2026-12-24: the merge differed from its first parent
// by 6 lines in one file and from the base by 247 files). The rule: for a merge M with parents P1 (the unit's side) and P2
// (the base's side), and B their merge base, a file is dropped base work when the unit never changed it (B..P1), the base
// did (B..P2), and M lost that change: one of the base's hunks is not in M (baseHunkLost). A file in neither parent (the
// merge's own) or one where only the merge's own edits differ from P2 is never dropped work (live, 2026-12-26, pb gap 16:
// merge 8beccae added a test file and fixed one line of a file the base added, and pb added a restore task that had
// nothing to restore). A generated file the merge rebuilt from merged sources is no drop.
// Node built-ins and git only.
import { execFileSync } from "node:child_process";

import { declaredGenerators, isGeneratedOf } from "./generated-files.mjs";
import { FINAL_CHECK_CRITERION } from "./questions.mjs";
import { pbTypeLine } from "./stated-type.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

// How many dropped files a record or a message names; the count is always the whole.
export const DROPPED_SHOWN = 10;

// git's output, or null where git says no. raw keeps it untrimmed (a file's text, whose first line may be indented).
const gitOr = (root, args, { raw = false } = {}) => {
  try {
    const out = execFileSync("git", ["-c", "core.quotepath=off", ...args], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
    return raw ? out : out.trim();
  } catch {
    return null;
  }
};

const lines = (text) => (text ?? "").split("\n").filter(Boolean);

const bounded = (all) => ({ files: all.slice(0, DROPPED_SHOWN), count: all.length });

// The files the merge dropped, pure: those that differ from the base side (differsFromBase) that the unit never changed
// (unitChanged), the base changed since the fork (baseChanged), the merge lost the base's change in (lost) and no generator
// writes. { files (at most DROPPED_SHOWN), count }.
export function droppedFiles({ differsFromBase, unitChanged, baseChanged, lost = () => true, isGenerated = () => false }) {
  return bounded(droppedAll(differsFromBase, { own: new Set(unitChanged), base: new Set(baseChanged), lost, isGenerated }));
}

const droppedAll = (differsFromBase, { own, base, lost, isGenerated }) =>
  [...new Set(differsFromBase)].filter((file) => !own.has(file) && base.has(file) && !isGenerated(file) && lost(file)).sort();

// The hunks of a git diff -U0, each { removed, added } (its lines without the sign), pure. A diff with no hunk (a binary
// file) gives none.
export function diffHunks(diff) {
  const hunks = [];
  for (const line of String(diff ?? "").split("\n")) {
    if (line.startsWith("@@")) hunks.push({ removed: [], added: [] });
    else if (hunks.length > 0 && line.startsWith("-")) hunks.at(-1).removed.push(line.slice(1));
    else if (hunks.length > 0 && line.startsWith("+")) hunks.at(-1).added.push(line.slice(1));
  }
  return hunks;
}

const holdsBlock = (lines, block) => lines.some((_, at) => block.every((line, i) => lines[at + i] === line));

// Whether the merge's lines (mergeLines) lost one of the base's hunks, pure. A hunk that adds lines is kept when at least
// half of its non-blank added lines are in the merge, so a line the merge itself fixed keeps the hunk; one that only
// removes lines is kept when the merge no longer holds them together. No hunk to read (a binary file) is a loss.
export function baseHunkLost(hunks, mergeLines) {
  if (hunks.length === 0) return true;
  const count = new Map();
  for (const line of mergeLines) count.set(line, (count.get(line) ?? 0) + 1);
  const kept = ({ removed, added }) => {
    const real = added.filter((line) => line.trim() !== "");
    if (real.length === 0) return removed.length === 0 || !holdsBlock(mergeLines, removed);
    const left = new Map(count);
    const found = real.filter((line) => {
      const n = left.get(line) ?? 0;
      if (n > 0) left.set(line, n - 1);
      return n > 0;
    }).length;
    return found * 2 >= real.length;
  };
  return !hunks.every(kept);
}

const generatedOf = (root, isGenerated) => isGenerated ?? isGeneratedOf(declaredGenerators(root));

// The merge's parents and every file it dropped, or null for a commit that is no two-parent merge (or one git cannot read).
function readDropped(root, sha, isGenerated) {
  const parents = lines(gitOr(root, ["rev-list", "--parents", "-n", "1", sha])).at(0)?.split(" ").slice(1) ?? [];
  if (parents.length !== 2) return null;
  const [firstParent, base] = parents;
  const fork = gitOr(root, ["merge-base", firstParent, base]);
  const differs = gitOr(root, ["diff", "--no-renames", "--name-only", base, sha]);
  const forked = fork !== null && fork !== "";
  const unit = forked ? gitOr(root, ["diff", "--no-renames", "--name-only", fork, firstParent]) : "";
  // With no fork to read, every file the merge differs from the base in counts as the base's and as lost.
  const baseSide = forked ? gitOr(root, ["diff", "--no-renames", "--name-only", fork, base]) : differs;
  if (differs === null || unit === null || baseSide === null) return null;
  const lost = (file) => !forked || baseHunkLost(diffHunks(gitOr(root, ["diff", "-U0", "--no-color", "--no-renames", fork, base, "--", file])), fileLines(root, sha, file));
  return { sha, firstParent, base, all: droppedAll(lines(differs), { own: new Set(lines(unit)), base: new Set(lines(baseSide)), lost, isGenerated: generatedOf(root, isGenerated) }) };
}

// The file's lines at the commit, none when it has no such file.
const fileLines = (root, sha, file) => {
  const text = gitOr(root, ["show", `${sha}:${file}`], { raw: true });
  return text === null ? [] : text.replace(/\n$/, "").split("\n");
};

// The merge sha read from git: { sha, firstParent, base, files, count } when it dropped base work, else null (a good merge,
// or no merge at all).
export function droppedBaseWork(root, sha, { isGenerated } = {}) {
  const read = readDropped(root, sha, isGenerated);
  if (read === null || read.all.length === 0) return null;
  const { all, ...merge } = read;
  return { ...merge, ...bounded(all) };
}

// Every merge on HEAD's first-parent line past the base the unit took in last (a fix unit's fixBase) that dropped base work
// still dropped at HEAD: a dropped file a later commit changed again (restored, or worked on) is settled. Oldest first.
// ref reads another commit for HEAD.
export function droppedBaseMerges(root, unit, { ref = "HEAD", isGenerated } = {}) {
  const from = unit?.fixOf ? unit.fixBase : unit?.baseSha;
  if (typeof from !== "string" || from === "") return [];
  const generated = generatedOf(root, isGenerated);
  const merges = lines(gitOr(root, ["rev-list", "--reverse", "--merges", "--first-parent", `${from}..${ref}`]));
  return merges.flatMap((sha) => {
    const read = readDropped(root, sha, generated);
    if (read === null || read.all.length === 0) return [];
    const changedSince = new Set(lines(gitOr(root, ["diff", "--no-renames", "--name-only", sha, ref, "--", ...read.all])));
    const still = read.all.filter((file) => !changedSince.has(file));
    if (still.length === 0) return [];
    const { all: _all, ...merge } = read;
    return [{ ...merge, ...bounded(still) }];
  });
}

// The plain words for a dropped merge, for a stop, a doubt or a refusal.
export const droppedText = ({ sha, base, files, count }) =>
  `the merge ${String(sha).slice(0, 12)} names the base ${String(base).slice(0, 12)} as its second parent but dropped its work in ${count} file${count === 1 ? "" : "s"} the unit never changed (${files.join(", ")}${more({ files, count })}), as if every file took the unit's side`;

const more = ({ files, count }) => (count > files.length ? `, and ${count - files.length} more` : "");

// The title of the task that brings back the base's work a merge dropped; one per merge.
export const restoreTitle = ({ sha }) => `Restore the base's work the merge ${String(sha).slice(0, 7)} dropped`;

// The task pb puts first among the unit's tasks still to do when a merge that dropped base work cannot be rolled back (it
// is pushed, or later commits stand on it): never a force-push, a commit on top brings the base's version back. Each file
// the unit never changed takes the base's version. { title, text, context }: text is the plan's markdown, context the same
// body for a unit with no plan, whose task runs from its own record (unit-end.mjs restoreStep).
export function restoreTask(merge) {
  const title = restoreTitle(merge);
  const base = String(merge.base).slice(0, 12);
  const body = [
    `**Goal:** ${droppedText(merge).replace(/^the/, "The")}. It is pushed or later commits stand on it, so it is never rewritten or force-pushed: bring the base's work back in a commit on top. Keep both sides' intent: the unit never changed these files, so each takes the base's version.`,
    "",
    `**Files to bring back:** ${merge.files.join(", ")}${more(merge)}. Each one as the base has it at ${base} (\`git checkout ${base} -- <file>\`); a file the base does not have is deleted.${merge.count > merge.files.length ? ` The rest are the files \`git diff --name-only ${base} ${String(merge.sha).slice(0, 12)}\` lists that \`git diff --name-only $(git merge-base ${String(merge.firstParent).slice(0, 12)} ${base}) ${String(merge.firstParent).slice(0, 12)}\` does not.` : ""}`,
    "",
    pbTypeLine("bug_fix", "a merge that dropped the base's work is a bug to fix"),
    "",
    "**Acceptance criteria:**",
    `- Every file listed matches the base's version at ${base}.`,
    `- ${FINAL_CHECK_CRITERION}`,
  ];
  const text = [`- [ ] **${title}**`, "", ...body.map((line) => (line === "" ? "" : `  ${line}`)), ""].join("\n");
  return { title, text, context: body.join("\n") };
}

// The first merge on the unit's line that dropped base work still dropped at HEAD, or null: { merge, pushed, rollback }.
// pushed: the unit's branch on remote holds it; rollback: unpushed and HEAD itself, so nothing stands on it.
export function droppedHold(root, unit, { remote, isGenerated } = {}) {
  if (unit === null || typeof unit !== "object") return null;
  const merge = droppedBaseMerges(root, unit, { isGenerated })[0];
  if (merge === undefined) return null;
  const remoteRef = `refs/remotes/${remote}/${unit.branch}`;
  const pushed = typeof unit.branch === "string" && typeof remote === "string" && gitOr(root, ["rev-parse", "--verify", "--quiet", remoteRef]) !== null && gitOr(root, ["merge-base", "--is-ancestor", merge.sha, remoteRef]) !== null;
  return { merge, pushed, rollback: !pushed && gitOr(root, ["rev-parse", "HEAD"]) === merge.sha };
}
