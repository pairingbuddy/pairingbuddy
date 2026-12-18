// A new test that passes at once is fine, but pb must prove it can fail. Live (2026-12-18): the safety net handed 9
// behaviours back to the build that a step outside RED and GREEN had written; their new tests passed at once, since the
// code was there, and pb could neither take them nor end the task. The rule now: when a test passes at RED, pb takes away
// the code it is meant to cover (those files as they were before that code was written), runs just that test, and it
// must fail; then pb puts every file back byte for byte and checks it did. A test that still passes is not testing that
// behaviour, and RED writes a better one. pb runs the proof itself: no agent can claim it.
// Pure but for swapFiles and proveCanFail, which reach the tree only through the io they are given.
import { codeFilesOf, gapFiles, importedPaths, importsReach } from "./edge-behaviour.mjs";

const SHORT = 12;
const listed = (paths) => paths.join(", ");

// The code a passing test is meant to cover. An edge gap: the files recorded with it (and those its words name), else
// the code the task changed that the test imports, else all the code the task changed. A plain RED: the task's code the
// test imports, else all of it (a test that runs a command imports none). Returns { files } and, when none, { why }.
export function proofTargets({ testFile, testText, gap = null, taskFiles = [], testDirectories = [] }) {
  const own = gap === null ? [] : gapFiles(gap).filter((path) => codeFilesOf([path], testDirectories).length > 0);
  if (own.length > 0) return { files: own };
  const task = codeFilesOf(taskFiles, testDirectories);
  if (task.length === 0) return { files: [], why: gap === null ? "the task changed no code yet, so there is no code of the task it could fail without" : `${gap.id} names no file its behaviour lives in, and the task changed no code yet, so there is no code it could fail without` };
  const imports = importedPaths(testText, testFile);
  const imported = task.filter((file) => importsReach(imports, file));
  return { files: imported.length > 0 ? imported : task };
}

// The states before the code was written, newest first: for an edge gap, before the commit of the step that handed it
// back (when that step committed), then before the task's first commit. [{ ref, what }]; none before any commit.
export function proofRefs({ gap = null, checkpoints = [], commits = [] }) {
  const refs = [];
  const key = gap?.from?.key;
  const wrote = typeof key === "string" ? (Array.isArray(checkpoints) ? checkpoints : []).find((one) => one?.key === key && one.committed === true && typeof one.sha === "string") : undefined;
  if (wrote !== undefined) refs.push({ ref: `${wrote.sha}^`, what: `before ${wrote.sha.slice(0, SHORT)}, the commit that wrote it` });
  const first = (Array.isArray(commits) ? commits : []).find((sha) => typeof sha === "string");
  if (first !== undefined && first !== wrote?.sha) refs.push({ ref: `${first}^`, what: "before the task" });
  return refs;
}

// ---------- taking the code away and putting it back ----------

export class RestoreFailed extends Error {}

// A path pb may change: relative, inside the repo, outside .git.
function assertRepoFile(path) {
  const parts = String(path).split("/");
  if (path === "" || String(path).startsWith("/") || parts.some((part) => part === ".." || part === "") || parts[0] === ".git") throw new RestoreFailed(`${path} is not a file of the repo, so pb does not touch it`);
}

const same = (a, b) => (a === null || b === null ? a === b : Buffer.compare(a, b) === 0);

// Each swap's file holds its before-state (null: taken out) while run runs, then is put back exactly as it was: its
// bytes and mode recorded first, put back in a finally, read again, put back once more if they differ, and a file still
// not as it was is named (RestoreFailed), never left changed silently. git stash is not used: it would touch the index
// and every other change. io: { read(path) -> Buffer|null, mode(path), write(path, bytes, mode), remove(path) }.
export async function swapFiles({ io, swaps, run }) {
  for (const { path } of swaps) assertRepoFile(path);
  const originals = swaps.map(({ path }) => ({ path, bytes: io.read(path), mode: io.mode(path) }));
  const putBack = (files) => {
    for (const { path, bytes, mode } of files) {
      if (bytes === null) io.remove(path);
      else io.write(path, bytes, mode);
    }
  };
  const differing = () => originals.filter(({ path, bytes }) => !same(io.read(path), bytes));
  try {
    for (const { path, before } of swaps) {
      if (before === null) io.remove(path);
      else io.write(path, before, io.mode(path));
    }
    return await run();
  } finally {
    putBack(originals);
    const again = differing();
    if (again.length > 0) {
      putBack(again);
      const still = differing();
      if (still.length > 0) throw new RestoreFailed(`pb could not put back ${listed(still.map(({ path }) => path))} as ${still.length === 1 ? "it was" : "they were"} before its proof ran: the tree is changed. This is a pb bug: report it, and restore ${still.length === 1 ? "the file" : "them"} with git before anything else`);
    }
  }
}

// ---------- the proof ----------

const failed = (run) => run.exitCode !== 0 && run.timedOut !== true;
const EXCERPT = 600;

// The proof for a test that passed: for each state before (refs), the target files that differ from it are put back to
// it while the test runs (run). A failing run proves the test can fail without that code. With no state before at all,
// pb takes the files out instead: a missing file is a mutation every test that runs it fails on. at(ref, path): the
// file's bytes at ref, or null; resolve(ref): its commit, or null. Returns { proven: true, files, ref, what, mutation,
// exitCode, excerpt } or { proven: false, why }.
export async function proveCanFail({ files, refs, io, at, resolve, run }) {
  const present = files.filter((path) => io.read(path) !== null);
  if (present.length === 0) return { proven: false, why: `none of ${listed(files)} is in the tree, so pb has no code to take away` };
  let tried = null;
  for (const { ref, what } of refs) {
    const sha = resolve(ref);
    if (sha === null) continue;
    const swaps = present.map((path) => ({ path, before: at(sha, path) })).filter(({ path, before }) => !same(before, io.read(path)));
    if (swaps.length === 0) continue;
    const ran = await swapFiles({ io, swaps, run });
    const changed = swaps.map(({ path }) => path);
    if (failed(ran)) return { proven: true, files: changed, ref: sha, what, mutation: "before", exitCode: ran.exitCode, excerpt: String(ran.excerpt ?? "").slice(-EXCERPT) };
    tried = { changed, what, ran };
  }
  if (tried !== null) return { proven: false, why: `it still passes with ${listed(tried.changed)} put back as ${tried.changed.length === 1 ? "it was" : "they were"} ${tried.what}${tried.ran.timedOut ? " (that run timed out)" : ""}` };
  const ran = await swapFiles({ io, swaps: present.map((path) => ({ path, before: null })), run });
  if (failed(ran)) return { proven: true, files: present, ref: null, what: "taken out, as no state before them was found", mutation: "deleted", exitCode: ran.exitCode, excerpt: String(ran.excerpt ?? "").slice(-EXCERPT) };
  return { proven: false, why: `no state before ${listed(present)} was found, and it ${ran.timedOut ? "timed out" : "still passes"} with ${present.length === 1 ? "that file" : "those files"} taken out` };
}

// The ledger's record of a proof: the files, the before-state's commit, how they were changed, and the failing output.
export const proofRecord = ({ files, ref, what, mutation, exitCode, excerpt }) => ({ files, ref, what, mutation, exitCode, excerpt });

// The refusal when a passing test is not proven to fail: the RED writes a better test.
export const notProvenText = (id, why) => `test ${id} passes at once, and a test that passes at once is taken only once pb proves it can fail: ${why}. So it is not testing that behaviour, and nothing was committed. Write a test that calls the code the behaviour runs in and checks what it does, so it fails without that code`;
