// Generated files are never mended by hand or by an agent: their generator writes them. The repo declares its generators
// in git-config.json "generated", each { command, check?, outputs }: the command that writes the outputs, an optional
// check that exits 0 when they are current (a --check run), and the globs of the files it writes. pb reads that list on
// a base merge (a conflicting output takes the base's side and is rebuilt once its sources hold no marker), after every
// take-in of the base and before every full suite (stale outputs are rebuilt and go in as one commit of their own), and
// at a Mend's commit (the outputs the resolution changed go in with it). The rules are pure; the reader is the one
// function that touches the disk.
import { readFileSync } from "node:fs";

import { matchesGlob } from "./glob-match.mjs";
import { tokenize } from "./test-run.mjs";
import { configFileOf } from "./plan-store.mjs";

export class GeneratedRefused extends Error {}

// The subject of the one commit pb adds after a take-in of the base when it rebuilds stale outputs (cli/pb.mjs
// rebuildAfterTakeIn). approval-carry.mjs reads it to tell that commit from any other.
export const REBUILD_SUBJECT = "chore: Rebuild the generated files from their sources";

// How long one generator or check may run.
export const GENERATOR_TIMEOUT_MS = 600_000;

const STATE_DIRECTORY = ".pairingbuddy/";
const nonEmpty = (text) => typeof text === "string" && text.trim() !== "";

// The repo's generators, each with its command and check split into words; [] when none is declared. A declaration pb
// cannot use is refused, naming what is wrong.
export function generatorsOf(config) {
  const generated = config?.generated;
  if (generated === undefined) return [];
  if (!Array.isArray(generated)) throw new GeneratedRefused('git-config.json: field "generated" must be a list of { command, check?, outputs }');
  return generated.map((each, i) => {
    const at = `git-config.json: generated[${i}]`;
    if (!nonEmpty(each?.command)) throw new GeneratedRefused(`${at} needs a command, the one that writes its outputs`);
    if (each.check !== undefined && !nonEmpty(each.check)) throw new GeneratedRefused(`${at}: check must be a command, one that exits 0 when the outputs are current`);
    if (!Array.isArray(each.outputs) || each.outputs.length === 0 || !each.outputs.every(nonEmpty)) throw new GeneratedRefused(`${at} needs outputs, a list of the globs of the files it writes`);
    return { command: tokenize(each.command), check: each.check === undefined ? null : tokenize(each.check), outputs: [...each.outputs] };
  });
}

// Whether a repo-relative path is a generator's output.
export const isGeneratedOf = (generators) => (path) => generators.some(({ outputs }) => outputs.some((glob) => matchesGlob(glob, path)));

// A stopped merge's conflicted files, split: the generated ones pb takes and rebuilds, and the ones left for the Mend.
// `resolved` are files pb settled already (a CHANGELOG kept both ways). An empty mend means no Mend task at all.
// unitFiles, when given: the files a commit of the unit's own changed (no merge). A conflicted file none of them changed
// has no change of the unit's to keep, so it takes the base's side by rule (baseSide) and never reaches the Mend (live,
// 2026-12-17: each base merge into PR 159 left 20 to 28 files for its Mend, most of them no commit of the unit's touched).
export function mergeSplit({ conflicted, resolved, isGenerated, unitFiles }) {
  const open = conflicted.filter((file) => !resolved.includes(file));
  const generated = open.filter(isGenerated);
  const rest = open.filter((file) => !isGenerated(file));
  if (!Array.isArray(unitFiles)) return { generated, mend: rest };
  const mine = new Set(unitFiles);
  return { generated, baseSide: rest.filter((file) => !mine.has(file)), mend: rest.filter((file) => mine.has(file)) };
}

// The files a Mend's commit takes, from the tree's status entries ({ index, worktree, path }, git status --porcelain):
// while the resolution is uncommitted (`resolving`), every tracked change since the merge and every generated output;
// once it is committed, only the generated outputs (any other change is a stage's, not the Mend's). An untracked file
// that is no output is never swept, and pb's state directory and the files pb keeps itself (`exclude`: the plan) are
// neither swept nor named. `left` is every other changed file, for pb to name instead of leaving it silently.
export function mendSweep({ entries, isGenerated, resolving, exclude = [] }) {
  const seen = entries.filter(({ path }) => !path.startsWith(STATE_DIRECTORY) && !exclude.includes(path));
  const tracked = seen.filter(({ index }) => index !== "?").map(({ path }) => path);
  const untracked = seen.filter(({ index }) => index === "?").map(({ path }) => path);
  const commit = resolving ? [...tracked, ...untracked.filter(isGenerated)] : [...tracked, ...untracked].filter(isGenerated);
  return { commit, left: seen.map(({ path }) => path).filter((path) => !commit.includes(path)) };
}

// Whether pb rebuilds the generated outputs now (cli/pb.mjs rebuildAfterTakeIn, the one rebuild step): after a take-in
// made now (git merges generated files as text and runs no generator; live, 2026-12-18: T8b, T9a and T9b each started
// their next task on a red suite), before any full suite pb runs or judges, and at every step's end (a rollback put the
// sources back: live, a rolled-back fix left a package's build stale and the next baseline red), so none fails on outputs
// a take-in, a commit or a rollback left stale (live, 2026-12-18: T8c's safety net failed the sync check three times). Never
// while a conflict marker is left (the Mend's commit rebuilds once the sources are resolved), on a dirty tree (the outputs
// may follow sources not committed yet) or off the unit's branch.
export function rebuildDue({ generators, marked, clean, onBranch, tookIn, settling }) {
  return generators.length > 0 && marked === 0 && clean && onBranch && (tookIn || settling);
}

// A generator that failed after a take-in, as the failed full suite at HEAD the unit records (rebaseSuite): its next step is
// then the Mend that names the generator and its output (unit-end.mjs mendTask), never a silent red.
export function generatorFailedSuite({ failed, head }) {
  return {
    passed: false,
    head,
    generator: true,
    failing: failed.map(({ command, exitCode, excerpt }) => ({ runner: "generator", exitCode, timedOut: false, durationMs: null, failures: [command], excerpt })),
  };
}

// The generators git-config.json declares, read leniently for pb status --action: [] when the file is missing, unreadable
// or its declaration unusable (pb refuses that where it loads the config).
export function declaredGenerators(root) {
  try {
    return generatorsOf(JSON.parse(readFileSync(configFileOf(root, "git-config.json"), "utf8")));
  } catch {
    return [];
  }
}
