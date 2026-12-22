// Scenario: review-pieces. Every review that takes a subject in pieces reads it the same way: the pieces are split over
// parts of the reviewer, a part that skipped pieces is run once more on only those, and what nobody read is named as not
// covered. The behaviour runs against each review path; the guard fails when a new path takes pieces another way.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";
import { readsPieces } from "../../shared-node/lens-merge.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const MODULES = ["keys", "labels", "lens-merge", "shell-word", "spent-line", "glob-match", "light-review"].map((name) => `// pb-inline-module shared-node/${name}.mjs`);
const wrapper = (name, call) => [`export const meta = { name: '${name}', description: 'test wrapper' };`, ...MODULES, "", "pbArgs = args;", `return await ${call}(args);`, ""].join("\n");

let root;
const built = {};
before(() => {
  root = mkdtempSync(join(tmpdir(), "pb-review-pieces-"));
  mkdirSync(join(root, "workflows-src", "stages"), { recursive: true });
  symlinkSync(join(REPO, "shared-node"), join(root, "shared-node"));
  symlinkSync(join(REPO, "workflows-src", "shared"), join(root, "workflows-src", "shared"));
  writeFileSync(join(root, "workflows-src", "stages", "lens-wrapper.mjs"), wrapper("lens-wrapper", "lensAttack"));
  writeFileSync(join(root, "workflows-src", "stages", "light-wrapper.mjs"), wrapper("light-wrapper", "lightReview"));
  execFileSync(process.execPath, [join(REPO, "scripts", "build-workflows.mjs"), "--root", root, "--src", join(root, "workflows-src"), "--out", join(root, "out")]);
  built.lens = join(root, "out", "lens-wrapper.js");
  built.light = join(root, "out", "light-wrapper.js");
});
after(() => rmSync(root, { recursive: true, force: true }));

const piecesOf = (n) => Array.from({ length: n }, (_, i) => `.pairingbuddy/run/subject/piece-${String(i + 1).padStart(2, "0")}.diff`);
const piecesIn = (prompt) => piecesOf(20).filter((piece) => prompt.includes(piece));
const LIGHT_REVIEW = JSON.parse(readFileSync(join(REPO, "contracts", "lenses.json"), "utf8")).lightReview;
const finding = { focus: "code-smell", rule: "r", severity: "medium", kind: "fix-here", title: "t", claim: "a claim", where: "shared-node/a.mjs:1" };

// Each review path: how to run it on some pieces, and the return of a reader that read the pieces it lists.
const PATHS = {
  "the lens attack (safety net, task end, PR review)": {
    file: () => built.lens,
    config: (pieces) => ({ stage: "code-safety-net", attempt: 1, task: "some-task", subject: { subject_diff: ".pairingbuddy/run/subject.diff" }, lenses: [{ name: "code", model: "sonnet" }], pieces }),
    reply: (read, findings = []) => ({ pb_key: "k", ambiguity: null, not_checked: null, findings: findings.map(({ focus, ...rest }) => rest), pieces_read: read }),
    notCovered: (result) => result.review.notCovered,
    findings: (result) => result.survivors.length + result.unrefuted.length,
    reader: "code lens",
  },
  "the build's per-test light review": {
    file: () => built.light,
    config: (pieces) => ({ stage: "code-tdd", attempt: 1, item: "t1", phase: "REFACTOR", changed: ["shared-node/a.mjs"], testConfig: { runners: { node: { test_directory: "tests/js", file_pattern: "*.test.mjs" } } }, lightReview: LIGHT_REVIEW, subject: { test_id: "t1", subject_diff: ".pairingbuddy/run/subject.diff" }, corpus: [], pieces }),
    reply: (read, findings = []) => ({ pb_key: "k", ambiguity: null, not_checked: null, focus_changes: [], findings, pieces_read: read }),
    notCovered: (result) => result.notCovered,
    findings: (result) => result.survivors.length,
    reader: "t1 light review",
  },
};

for (const [name, path] of Object.entries(PATHS)) {
  const run = (pieces, agent) => runScript(path.file(), { args: path.config(pieces), agent });

  test(`${name}: every reader is told to read its pieces whole and list them`, async () => {
    const { calls } = await run(piecesOf(2), async (prompt) => path.reply(piecesIn(prompt)));

    assert.equal(calls.length, 1);
    assert.deepEqual(piecesIn(calls[0].prompt), piecesOf(2));
    assert.match(calls[0].prompt, /pieces_read/);
  });

  test(`${name}: many pieces are split over parts, each piece read by exactly one part`, async () => {
    const { calls, result } = await run(piecesOf(9), async (prompt) => path.reply(piecesIn(prompt)));

    assert.equal(calls.length, 3, "nine pieces at four per part");
    assert.deepEqual(calls.flatMap(({ prompt }) => piecesIn(prompt)).sort(), piecesOf(9));
    assert.deepEqual(path.notCovered(result), []);
  });

  test(`${name}: a reader that skipped pieces is run once more on only those, and its findings count`, async () => {
    let first = true;
    const agent = async (prompt) => {
      if (!first) return path.reply(piecesIn(prompt), [finding]);
      first = false;
      return path.reply([piecesOf(3)[0]]);
    };

    const { calls, result } = await run(piecesOf(3), agent);

    assert.equal(calls.length, 2, "one retry");
    assert.deepEqual(piecesIn(calls[1].prompt), piecesOf(3).slice(1), "the retry reads only the skipped pieces");
    assert.equal(path.findings(result), 1, "the retry's finding is in the review");
    assert.deepEqual(path.notCovered(result), [], "nothing is left unread");
  });

  test(`${name}: readers' own notes about pieces they skipped are not shown; the coverage record speaks`, async () => {
    let n = 0;
    const agent = async () => {
      n += 1;
      return { ...path.reply(n === 1 ? [piecesOf(2)[0]] : []), not_checked: "I skipped part of the diff." };
    };

    const { result } = await run(piecesOf(2), agent);

    assert.deepEqual(path.notCovered(result), [`the ${path.reader} did not read ${piecesOf(2)[1]}, even when asked again`]);
  });

  test(`${name}: pieces nobody read after the retry are named as not covered`, async () => {
    const { calls, result } = await run(piecesOf(2), async () => path.reply([]));

    assert.equal(calls.length, 2, "one retry, no more");
    assert.ok(path.notCovered(result).some((line) => piecesOf(2).every((piece) => line.includes(piece))), `got ${JSON.stringify(path.notCovered(result))}`);
  });
}

// The guard: a review path that takes pieces must go through coverPieces, the one shared reading of them.
const SRC = join(REPO, "workflows-src");
const sourcesIn = (dir) => readdirSync(join(SRC, dir)).filter((name) => name.endsWith(".mjs")).map((name) => ({ name: `${dir}/${name}`, text: readFileSync(join(SRC, dir, name), "utf8") }));
const SOURCES = [...sourcesIn("shared"), ...sourcesIn("stages")];
const code = (text) => text.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");

test("guard: every shared function that spawns a reviewer with pieces reads them through coverPieces", () => {
  const takers = SOURCES.filter(({ name, text }) => name.startsWith("shared/") && /agentType: 'pairingbuddy:lens'/.test(text));
  assert.ok(takers.length >= 2, "the lens attack and the light review spawn reviewers");
  for (const { name, text } of takers) assert.ok(/coverPieces\(/.test(code(text)), `${name} spawns a reviewer but does not read pieces through coverPieces`);
});

test("guard: only coverPieces tells a reviewer how to read pieces", () => {
  const hand = SOURCES.filter(({ name, text }) => name !== "shared/cover-pieces.mjs" && /pieces_read/.test(code(text)));
  assert.deepEqual(hand.map(({ name }) => name), [], "a path reading pieces_read itself skips the shared retry");
});

// A lens round reads pieces only in a piece stage (PIECE_STAGES): the PR review reads its body whole, one part per lens.
test("guard: every stage that reviews the subject diff in pieces hands its pieces to the review", () => {
  const inPieces = (name, text) => readsPieces(name.replace(/^stages\//, "").replace(/\.mjs$/, "")) || /lightReview\(/.test(code(text));
  const reviewsDiff = SOURCES.filter(({ name, text }) => name.startsWith("stages/") && /subject_diff/.test(code(text)) && /(lensAttack|lightReview)\(/.test(code(text)) && inPieces(name, text));
  assert.ok(reviewsDiff.length >= 2, `the safety net and the build review the diff in pieces; got ${reviewsDiff.map(({ name }) => name)}`);
  for (const { name, text } of reviewsDiff) assert.match(code(text), /^\s*pieces[,}]|[{,]\s*pieces[,}\s]/m, `${name} reviews the subject diff but does not pass its pieces`);
});
