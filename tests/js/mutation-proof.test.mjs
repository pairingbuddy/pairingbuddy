// A new test that passes at once is fine, but pb must see it fail (shared-node/mutation-proof.mjs): the agent that wrote
// it names a tiny mutation of the code it tests, pb applies it, runs the test, expects it to fail, and puts the file back
// byte for byte. These tests read no repo: the files and the run are fakes.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { RestoreFailed, leftChanged, mutatedText, proveByMutation, withFileAs } from "../../shared-node/mutation-proof.mjs";

// An in-memory tree: path -> { bytes, mode }.
function fakeTree(files) {
  const tree = new Map(Object.entries(files).map(([path, text]) => [path, { bytes: Buffer.from(text), mode: 0o644 }]));
  const io = {
    read: (path) => (tree.has(path) ? Buffer.from(tree.get(path).bytes) : null),
    mode: (path) => tree.get(path)?.mode ?? null,
    write: (path, bytes, mode) => tree.set(path, { bytes: Buffer.from(bytes), mode: mode ?? tree.get(path)?.mode ?? 0o644 }),
  };
  const text = (path) => (tree.has(path) ? tree.get(path).bytes.toString() : null);
  return { io, tree, text };
}

const CODE = "export function total(lines) {\n  if (lines.length === 0) return 0;\n  return lines.reduce((a, b) => a + b);\n}\n";
const FLIP = "--- a/src/total.mjs\n+++ b/src/total.mjs\n@@ -2,1 +2,1 @@\n-  if (lines.length === 0) return 0;\n+  if (lines.length === 0) return 1;\n";
const isProduction = (path) => path.startsWith("src/");
// The test passes while src/total.mjs returns 0 for no lines.
const runOf = (text) => async () => (String(text("src/total.mjs")).includes("return 0;") ? { exitCode: 0, timedOut: false, excerpt: "1 passed" } : { exitCode: 1, timedOut: false, excerpt: "1 failed: expected 0, got 1" });

describe("applying a mutation", () => {
  test("one hunk replaces its old lines, found once in the file", () => {
    assert.deepEqual(mutatedText(CODE, FLIP), { text: CODE.replace("return 0;", "return 1;") });
  });

  test("a hunk with no header lines applies too", () => {
    assert.deepEqual(mutatedText(CODE, "-  if (lines.length === 0) return 0;\n+  if (lines.length === 0) return 1;\n").text, CODE.replace("return 0;", "return 1;"));
  });

  for (const [name, diff, problem] of [
    ["lines the file does not hold", "-  return nothing;\n+  return 1;\n", /does not hold/],
    ["two hunks", `${FLIP}@@ -3,1 +3,1 @@\n-  return lines.reduce((a, b) => a + b);\n+  return 0;\n`, /one hunk/],
    ["a change of nothing", "   return lines.reduce((a, b) => a + b);\n", /changes nothing/],
    ["old lines found twice", "-lines\n+rows\n", /more than once/],
  ]) {
    test(`${name} does not apply`, () => assert.match(mutatedText(CODE, diff).problem, problem));
  }
});

describe("the proof, one family", () => {
  const cases = [
    { name: "the mutation breaks it: proven", mutation: { file: "src/total.mjs", diff: FLIP }, expect: { proven: true } },
    { name: "the mutation does not break it: survived", mutation: { file: "src/total.mjs", diff: FLIP }, run: async () => ({ exitCode: 0, timedOut: false, excerpt: "1 passed" }), expect: { survived: true } },
    { name: "no mutation given: missing", mutation: undefined, expect: { missing: /names no mutation/ } },
    { name: "a mutation without a diff: missing", mutation: { file: "src/total.mjs" }, expect: { missing: /names no mutation/ } },
    { name: "a mutation of a test file: rejected", mutation: { file: "tests/total.test.mjs", diff: "-a\n+b\n" }, expect: { missing: /not a production file/ } },
    { name: "a mutation of a file outside the repo: rejected", mutation: { file: "../src/total.mjs", diff: FLIP }, expect: { missing: /not a production file/ } },
    { name: "a mutation that does not apply: missing", mutation: { file: "src/total.mjs", diff: "-nothing\n+else\n" }, expect: { missing: /does not hold/ } },
    { name: "a mutated run that times out: missing", mutation: { file: "src/total.mjs", diff: FLIP }, run: async () => ({ exitCode: 124, timedOut: true, excerpt: "" }), expect: { missing: /timed out/ } },
  ];
  for (const { name, mutation, run, expect } of cases) {
    test(`${name}, and every file is back byte for byte`, async () => {
      const { io, tree, text } = fakeTree({ "src/total.mjs": CODE, "tests/total.test.mjs": "a\n" });
      tree.get("src/total.mjs").mode = 0o755;
      const seen = [];
      const runner = run ?? runOf(text);

      const proof = await proveByMutation({ mutation, io, isProduction, run: async () => {
        seen.push(text("src/total.mjs"));
        return runner();
      } });

      if (expect.proven) {
        assert.equal(proof.proven, true);
        assert.deepEqual(proof.record, { file: "src/total.mjs", diff: FLIP, exitCode: 1, excerpt: "1 failed: expected 0, got 1" });
        assert.deepEqual(seen, [CODE.replace("return 0;", "return 1;")], "the test ran once, on the mutated file");
      }
      if (expect.survived) assert.deepEqual(proof, { proven: false, survived: true, file: "src/total.mjs" });
      if (expect.missing) assert.match(proof.missing, expect.missing);
      assert.deepEqual([text("src/total.mjs"), tree.get("src/total.mjs").mode, text("tests/total.test.mjs")], [CODE, 0o755, "a\n"]);
    });
  }
});

describe("putting the file back", () => {
  test("a run that throws still puts the file back, and the error goes on", async () => {
    const { io, text } = fakeTree({ "src/a.mjs": "code\n" });

    await assert.rejects(withFileAs({ io, path: "src/a.mjs", bytes: Buffer.from("mutated\n"), run: async () => {
      throw new Error("runner died");
    } }), /runner died/);
    assert.equal(text("src/a.mjs"), "code\n");
  });

  test("a file that cannot be put back is named, never left silently changed", async () => {
    const { io } = fakeTree({ "src/a.mjs": "code\n" });
    let writes = 0;
    const broken = { ...io, write: (path, bytes, mode) => {
      writes += 1;
      io.write(path, writes === 1 ? bytes : Buffer.from("wrong"), mode);
    } };

    await assert.rejects(withFileAs({ io: broken, path: "src/a.mjs", bytes: Buffer.from("mutated\n"), run: async () => "ran" }), (error) => error instanceof RestoreFailed && /src\/a\.mjs/.test(error.message));
  });
});

// What a proof left changed is pb's own to put back (principle 3: pb repairs its own environment, never the human): the
// tracked paths git shows after the proof that it did not show before. A path already changed before stays the human's.
test("the paths a proof left changed are those git shows now and did not show before", () => {
  const before = " M notes.txt";
  const after = " M notes.txt\n M src/a.mjs\nMM src/b file.mjs";
  assert.deepEqual(leftChanged(before, after), ["src/a.mjs", "src/b file.mjs"]);
  assert.deepEqual(leftChanged(before, before), []);
  assert.deepEqual(leftChanged("", null), []);
});
