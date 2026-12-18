// A new test that passes at once is fine, but pb must prove it can fail: add the test, see it pass, take away the code,
// see it fail, put it back. One rule: the code is every code file the unit's branch changed since its merge-base with its
// base (no tests, no declared generated outputs), each put back as it was at the merge-base (taken out if new). Just that
// test runs; then every file is put back byte for byte, in a finally, and checked. It fails: proven. It still passes: it
// does not test this change, and RED is refused. pb cannot run the proof (no branch change, no merge-base, an error):
// the test is taken, with a doubt the human weighs at publish. pb runs the proof itself: no agent can claim it.
// Pure but for swapFiles and proveCanFail, which reach the tree only through the io they are given.
import { codeFilesOf } from "./edge-behaviour.mjs";

const listed = (paths) => paths.join(", ");

// The code files the branch changed: changed paths less tests and generated outputs.
export const branchCodeFiles = ({ changed = [], testDirectories = [], isGenerated = () => false }) => codeFilesOf(changed, testDirectories).filter((path) => !isGenerated(path));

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

const EXCERPT = 600;

// files: the branch's code files; at(path): its bytes at the merge-base, or null when it is new; base: the merge-base.
// Returns { proven: true, record } (record: what the ledger keeps), { proven: false, why } when it still passes, or
// { proven: false, cannot } when pb could not run the proof (no change to take away, a timeout).
export async function proveCanFail({ files, base, io, at, run }) {
  const swaps = files.map((path) => ({ path, before: at(path) })).filter(({ path, before }) => !same(before, io.read(path)));
  if (swaps.length === 0) return { proven: false, cannot: "this branch changed no code file since its merge-base" };
  const ran = await swapFiles({ io, swaps, run });
  if (ran.timedOut === true) return { proven: false, cannot: "its run without this branch's code timed out" };
  const changed = swaps.map(({ path }) => path);
  if (ran.exitCode !== 0) return { proven: true, record: { files: changed, base, exitCode: ran.exitCode, excerpt: String(ran.excerpt ?? "").slice(-EXCERPT) } };
  return { proven: false, why: "it still passes without this branch's code: it doesn't test this change" };
}

// The refusal when a passing test still passes without the branch's code: the RED writes a better test.
export const notProvenText = (id, why) => `test ${id} passes at once, and ${why} (pb ran it with every code file this branch changed as it was at its merge-base). Nothing was committed. Write a test that calls the code the behaviour runs in and checks what it does, so it fails without that code`;

// The doubt pb records when it could not run the proof: the test is taken, and the human judges it at publish.
export const proofDoubtText = (name, reason) => `${name} passes at once; pb could not prove it fails without its code: ${reason}`;
