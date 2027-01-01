// H3, read the same way by every path that ends or ships work: only a recorded green full suite on HEAD's content counts.
// No record, a failed one, or one at another HEAD is never green. The step tier records into tests.checkpoint, which no
// end reads, so it can only ever show here as no record.
import { suiteGreen } from "./baseline.mjs";
import { stalled } from "./limits.mjs";

// The node of a task type's graph whose evidence holds the full suite (tests:full); null for a type that runs none.
export function fullSuiteStage(graph) {
  return graph?.nodes?.find((node) => (node.evidence ?? []).includes("tests:full"))?.name ?? null;
}

// How a recorded full suite stands for HEAD: "missing", "moved" (it ran on other content), "failed", or "green". A run at
// another commit with HEAD's tree stands: committing exactly what the suite ran on keeps it. The one reader of whether
// the suite is green on HEAD: task end, a stage's finish, the gates, publish and the unit's end all read it here. Given
// inputs (auto-loop.mjs parkInputs now), a red taken under others, or with none recorded, has moved too: run it again.
export function fullRunStanding(full, head, headTree, inputs) {
  if (full === undefined || full === null) return "missing";
  const onHead = full.head === head || (typeof full.tree === "string" && typeof headTree === "string" && full.tree === headTree);
  if (!onHead) return "moved";
  return suiteGreen(full) ? "green" : inputs === undefined || full.inputs === inputs ? "failed" : "moved";
}

// The newest of these recorded suites that ran on HEAD's content (fullRunStanding), or null when none did.
export function suiteAtHead(records, head, headTree) {
  return records.filter((record) => ["green", "failed"].includes(fullRunStanding(record, head, headTree))).at(-1) ?? null;
}

// The full suites a unit recorded, oldest first: each task's at its end, the one after a base merge, then the publish run's own.
export const unitSuites = (unit, runSuite = null) => [...(unit?.tasks ?? []).map((task) => task?.fullSuite), unit?.rebaseSuite, runSuite].filter((suite) => suite !== null && suite !== undefined);

// A recorded suite as a unit or a publish keeps it: whether it is green (suiteGreen), and the head and tree it ran on.
export const suiteSummary = (record) => (record === undefined || record === null ? null : { passed: suiteGreen(record), head: record.head, ...(typeof record.tree === "string" ? { tree: record.tree } : {}) });

// Whether a record ran on this tree under these inputs (parkInputs), its one fingerprint (Progress rule 3); what pb test
// --full keeps there rather than run again: a passing full run, or the baseline (judged against itself), or null.
export const ranOn = (record, { tree, inputs }) => typeof tree === "string" && tree !== "" && record?.tree === tree && typeof inputs === "string" && record.inputs === inputs;
export function reusableFull({ full, baseline } = {}, on) {
  if (ranOn(full, on) && suiteGreen(full)) return { from: "full", record: full };
  if (ranOn(baseline, on)) return { from: "baseline", record: baseline };
  return null;
}

// A unit is finished code at HEAD when its last task ended there, nothing came after it, and that task's own full suite
// passed at its head.
export function lastTaskGreen(unit, head, runCommits) {
  const last = unit?.tasks?.at(-1);
  if (typeof last?.headSha !== "string" || last.headSha !== head || (runCommits ?? []).length > 0) return false;
  return fullRunStanding(last.fullSuite, last.headSha, null) === "green";
}

// The newest commit a unit's code is green at (progress rule 2), what settling keeps: the first of commits (newest first; by
// default its suites' heads) where a full suite of the unit or its run (runSuite) stands green, never under the floor where
// the base is taken in (the mend, else an oldest merge; commits hold the base: log --ancestry-path), else the floor, or null.
export function greenWorkAt(unit, runSuite = null, commits = undefined) {
  const suites = unitSuites(unit, runSuite), floor = commits?.findIndex(({ mend, parents }, at) => mend || (at === commits.length - 1 && parents?.length > 1)) ?? -1;
  return (commits ?? suites.map(({ head, tree }) => ({ sha: head, tree })).reverse()).slice(0, floor + 1 || undefined).find(({ sha, tree }) => suites.some((suite) => fullRunStanding(suite, sha, tree) === "green"))?.sha ?? commits?.[floor]?.sha ?? null;
}
export const lastGreenSha = (unit) => greenWorkAt(unit) ?? unit?.baseSha ?? null; // A unit is stacked on there (principle 4), else at its base.

// Whether the early full suite runs after this GREEN (tests.early: { counts, outside }, undefined before its first run). It
// runs after the task's first GREEN, and again after each GREEN while failures outside the task are left and its runs make
// progress (the one stall rule, limits.mjs: counts is how many failed outside after each run).
export const earlySuiteDue = (early) => early === undefined || (early.outside.length > 0 && !stalled(early.counts ?? []));
