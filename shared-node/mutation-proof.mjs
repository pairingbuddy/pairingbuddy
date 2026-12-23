// A new test that passes at once is fine, but pb must see it fail: add the test, see it pass, make a tiny temporary change
// to the code it tests, run the test, see it fail, put the code back. The agent that wrote the test names the change in
// its return (mutation: { file, diff }, one small hunk of a production file, never a test file); pb applies it, runs just
// that test, then puts the file back byte for byte in a finally and checks it. Three outcomes: it fails, proven; it still
// passes, survived (the test does not check the code it claims to); no mutation pb can apply, missing. pb runs the proof
// itself: no agent can claim it. Pure but for withFileAs and proveByMutation, which reach the tree only through io.

export class RestoreFailed extends Error {}

// The tracked paths a proof left changed, from git status --porcelain=v1 before and after it: the lines git shows now and
// did not show before. pb puts them back itself (principle 3); a path changed before the proof stays as it was.
export function leftChanged(before, after) {
  const was = new Set(String(before ?? "").split("\n"));
  return String(after ?? "").split("\n").filter((line) => line !== "" && !was.has(line)).map((line) => line.slice(3).split(" -> ").at(-1));
}

// A path pb may change: relative, inside the repo, outside .git.
const isRepoFile = (path) => {
  const parts = String(path).split("/");
  return path !== "" && !String(path).startsWith("/") && !parts.some((part) => part === ".." || part === "") && parts[0] !== ".git";
};

const same = (a, b) => (a === null || b === null ? a === b : Buffer.compare(a, b) === 0);

// One hunk of a unified diff applied to text: its old lines (context and -) found exactly once, replaced by its new lines
// (context and +). Returns { text } or { problem }.
export function mutatedText(text, diff) {
  const lines = String(diff).replace(/\n+$/, "").split("\n");
  const hunks = lines.filter((line) => line.startsWith("@@")).length;
  if (hunks > 1) return { problem: "it has more than one hunk, and a mutation is one hunk" };
  const body = hunks === 1 ? lines.slice(lines.findIndex((line) => line.startsWith("@@")) + 1) : lines.filter((line) => !/^(?:--- |\+\+\+ |diff |index )/.test(line));
  const kept = body.filter((line) => !line.startsWith("\\"));
  const side = (mark) => kept.filter((line) => line === "" || line[0] === " " || line[0] === mark).map((line) => line.slice(1)).join("\n");
  const [before, after] = [side("-"), side("+")];
  if (before === after) return { problem: "it changes nothing" };
  if (before === "") return { problem: "it removes no line, so it has nothing to find in the file" };
  const at = text.indexOf(before);
  if (at === -1) return { problem: "the file does not hold its old lines" };
  if (text.indexOf(before, at + 1) !== -1) return { problem: "its old lines appear more than once in the file" };
  return { text: text.slice(0, at) + after + text.slice(at + before.length) };
}

// The file holds bytes while run runs, then is put back exactly as it was: its bytes and mode recorded first, written back
// in a finally (twice at most) until it reads as it was, else named (RestoreFailed), never left changed silently. No git
// stash: it would touch the index and every other change.
// io: { read(path) -> Buffer|null, mode(path), write(path, bytes, mode) }.
export async function withFileAs({ io, path, bytes, run }) {
  const [original, mode] = [io.read(path), io.mode(path)];
  try {
    io.write(path, bytes, mode);
    return await run();
  } finally {
    for (let tries = 0; tries < 2 && !same(io.read(path), original); tries += 1) io.write(path, original, mode);
    if (!same(io.read(path), original)) throw new RestoreFailed(`pb could not put back ${path} as it was before its proof ran: the tree is changed. This is a pb bug: report it, and restore the file with git before anything else`);
  }
}

const EXCERPT = 600;

// mutation: the return's { file, diff }; isProduction(path): a code file of the repo that is no test. Returns
// { proven: true, record }, { proven: false, survived: true, file }, or { proven: false, missing: reason }.
export async function proveByMutation({ mutation, io, run, isProduction }) {
  const { file, diff } = mutation ?? {};
  if (typeof file !== "string" || typeof diff !== "string" || file === "" || diff.trim() === "") return { proven: false, missing: "its return names no mutation (file and diff)" };
  if (!isRepoFile(file) || !isProduction(file)) return { proven: false, missing: `its mutation's file ${file} is not a production file (a code file of the repo that is no test)` };
  const now = io.read(file);
  if (now === null) return { proven: false, missing: `its mutation's file ${file} does not exist` };
  const mutated = mutatedText(now.toString("utf8"), diff);
  if (mutated.problem !== undefined) return { proven: false, missing: `its mutation does not apply to ${file}: ${mutated.problem}` };
  const ran = await withFileAs({ io, path: file, bytes: Buffer.from(mutated.text, "utf8"), run });
  if (ran.timedOut === true) return { proven: false, missing: "its run under the mutation timed out" };
  if (ran.exitCode !== 0) return { proven: true, record: { file, diff, exitCode: ran.exitCode, excerpt: String(ran.excerpt ?? "").slice(-EXCERPT) } };
  return { proven: false, survived: true, file };
}

// Sent back to RED once: the test is to check the behaviour, or the return is to name a mutation that applies.
export const sendBackText = (name, proof) =>
  proof.survived
    ? `${name} passes at once and still passes with ${proof.file} changed as your mutation says: it does not check the code it claims to. Make the test check that behaviour, so it fails under a tiny change to that code, and name that change in mutation`
    : `${name} passes at once, and pb must see it fail under a tiny change to the code it tests, but ${proof.missing}. Name one in mutation: { file, diff }, a unified diff of one small hunk of a production file (never a test file) that breaks the behaviour the test checks (flip a condition, return early, drop a field). pb applies it, runs the test, expects it to fail, then puts the file back`;

// The doubt pb records once the send-back is spent: the test is taken, and the human judges it at publish.
export const proofDoubtText = (name, proof) =>
  proof.survived ? `${name} passes at once and still passes with ${proof.file} changed by its mutation: it may not check the code it claims to` : `${name} passes at once, and pb could not see it fail: ${proof.missing}`;
