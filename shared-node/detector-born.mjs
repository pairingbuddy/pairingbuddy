// The work a detector raised, and what is left of it once the detector stops firing (pb gap 17). Two detectors add tasks:
// a merge that dropped the base's work (dropped-base-work.mjs: the restore task) and a merge that left conflicts marked
// (the conflict Mend). A question a gate raises while such a task's detector fires is that detector's, and carries its key
// ({ detector, sha }); a rework settled from it is too, through the question that names it. Once the detector no longer
// fires at HEAD (a fixed false alarm, a merge put right some other way), the premise is gone: pb retires the question, and
// a rework no task ran yet, with a note, before it runs (live, 2026-12-26: #385 fixed the false alarm on T11w's merge
// 8beccae, yet question 9 from the restore task's review was settled into Rework 4, which would restore files the merge
// never dropped). The one rule for every such question and rework is retireStale; detectorFires reads the detector at HEAD.
// A Mend's review of its own resolution is raised once the markers are gone, so it carries no key and is never retired here.
import { execFileSync } from "node:child_process";

import { droppedBaseMerges } from "./dropped-base-work.mjs";
import { CONFLICT_MEND as CONFLICT_MEND_TITLE, RESTORE as RESTORE_TITLE } from "./task-once.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

export const DROPPED_BASE = "dropped-base-work";
export const CONFLICT_MEND = "conflict-mend";

const titleOf = (text) => String(text ?? "").split("\n")[0].trim();

// The detector a task's title names, with its merge, or null for a task no detector added.
export function detectorKeyOfTitle(text) {
  const title = titleOf(text);
  const restore = RESTORE_TITLE.exec(title);
  if (restore !== null) return { detector: DROPPED_BASE, sha: restore[1] };
  const mend = CONFLICT_MEND_TITLE.exec(title);
  return mend === null ? null : { detector: CONFLICT_MEND, sha: mend[1] };
}

// The key a question raised in the task is stamped with: the task's detector's, while it fires. fires(key) reads it.
export function stampDetector(task, fires) {
  const key = detectorKeyOfTitle(task);
  return key !== null && fires(key) ? key : null;
}

// A question's detector: the key it carries, else, for one an older pb raised before keys were stamped, a restore task's
// own: every question of a restore task is about the base work its merge dropped.
export function detectorKeyOf(question) {
  if (question?.detector?.detector !== undefined) return question.detector;
  const key = detectorKeyOfTitle(question?.task);
  return key?.detector === DROPPED_BASE ? key : null;
}

const WORDS = { [DROPPED_BASE]: "drops the base's work", [CONFLICT_MEND]: "leaves conflicts marked" };
export const retiredNote = (key) => `Retired by pb: it came from the ${key.detector} detector, which no longer finds that the merge ${key.sha} ${WORDS[key.detector] ?? "needs work"} at HEAD, so there is nothing left for it to do.`;

const doneTitles = (unit) => new Set((unit?.tasks ?? []).map(({ title }) => titleOf(title)));

// Whether the question is still work a detector raised: open, answered and not settled, or settled as a rework no task
// ran yet and not running now.
function retirable(question, done, running) {
  if (question?.settled === undefined) return true;
  return question.settled === "rework" && typeof question.rework === "string" && !done.has(titleOf(question.rework)) && question.rework !== running;
}

// The unit with every question a detector raised that no longer fires retired (settled "retired", with the note; one no
// answer was given gets pb's), and which: [{ n, rework? }] (rework: the task the plan drops). The unit as it was when none
// is. fires(key): whether the detector fires at HEAD; running: the title of the task a run is running now. Pure.
export function retireStale(unit, { fires, running = null, at = new Date().toISOString() }) {
  const done = doneTitles(unit);
  const retired = [];
  const questions = (unit?.questions ?? []).map((question, i) => {
    const key = detectorKeyOf(question);
    if (key === null || !retirable(question, done, running) || fires(key)) return question;
    const note = retiredNote(key);
    retired.push({ n: i + 1, ...(question.settled === "rework" ? { rework: question.rework } : {}) });
    const answered = typeof question.answer === "string" ? {} : { answer: `Retired: ${note}`, answeredBy: "pb", answeredAt: at };
    return { ...question, ...answered, settled: "retired", retired: note, detector: key };
  });
  return retired.length === 0 ? { unit, retired } : { unit: { ...unit, questions }, retired };
}

// A plan's restore tasks still to do whose merge no longer drops anything at HEAD: no run is left for them. Never the task
// running now (running: its title). tasks: { title, checked }.
export function staleRestoreTasks(tasks, { fires, running = null }) {
  return (tasks ?? []).filter(({ title, checked }) => {
    const key = detectorKeyOfTitle(title);
    return checked !== true && key?.detector === DROPPED_BASE && titleOf(title) !== running && !fires(key);
  }).map(({ title }) => title);
}

const gitOr = (root, args) => {
  try {
    return execFileSync("git", ["-c", "core.quotepath=off", ...args], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }).trim();
  } catch {
    return null;
  }
};
const lines = (text) => (text ?? "").split("\n").filter(Boolean);
const sameSha = (full, short) => typeof full === "string" && typeof short === "string" && short !== "" && full.startsWith(short);

// Whether the detector of key fires at ref (HEAD) for the unit: the merge still drops the base's work there
// (dropped-base-work.mjs droppedBaseMerges), or a file the merge left conflicted still holds a marker (or is unmerged).
export function detectorFires(root, unit, key, { ref = "HEAD" } = {}) {
  if (key?.detector === DROPPED_BASE) return droppedBaseMerges(root, unit, { ref }).some(({ sha }) => sameSha(sha, key.sha));
  if (key?.detector !== CONFLICT_MEND) return false;
  const merge = (Array.isArray(unit?.mergeConflicts) ? unit.mergeConflicts : []).find(({ sha }) => sameSha(sha, key.sha));
  if (merge === undefined || gitOr(root, ["merge-base", "--is-ancestor", merge.sha, ref]) === null) return false;
  const files = Array.isArray(merge.files) ? merge.files : [];
  const scope = files.length === 0 ? [] : ["--", ...files];
  const marked = lines(gitOr(root, ["grep", "-l", "-E", "^(<<<<<<< |>>>>>>> )", ref, ...scope]));
  const unmerged = ref === "HEAD" ? lines(gitOr(root, ["diff", "--name-only", "--diff-filter=U", ...scope])) : [];
  return marked.length > 0 || unmerged.length > 0;
}

// The fires function for the unit at ref, each key read once.
export function firesFor(root, unit, { ref = "HEAD" } = {}) {
  const seen = new Map();
  return (key) => {
    const id = `${key.detector}:${key.sha}`;
    if (!seen.has(id)) seen.set(id, detectorFires(root, unit, key, { ref }));
    return seen.get(id);
  };
}
