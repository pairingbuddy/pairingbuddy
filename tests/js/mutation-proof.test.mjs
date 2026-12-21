// A new test that passes at once is fine, but pb must prove it can fail (shared-node/mutation-proof.mjs): pb puts every
// code file the branch changed back as it was at its merge-base, runs the test, sees it fail, and puts the code back byte
// for byte. These tests read no repo: the files, the merge-base and the run are fakes.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { branchCodeFiles, predatesText, proveCanFail, RestoreFailed, swapFiles } from "../../shared-node/mutation-proof.mjs";

const BASE = "c".repeat(40);

test("the code is every code file the branch changed, never a test or a generated output", () => {
  const changed = ["src/reader.mjs", "src/writer.mjs", "tests/reader.test.mjs", "dist/bundle.mjs", "README.md"];

  assert.deepEqual(branchCodeFiles({ changed, isGenerated: (path) => path.startsWith("dist/") }), ["src/reader.mjs", "src/writer.mjs"]);
});

// An in-memory tree: path -> { bytes, mode }.
function fakeTree(files) {
  const tree = new Map(Object.entries(files).map(([path, text]) => [path, { bytes: Buffer.from(text), mode: 0o644 }]));
  const io = {
    read: (path) => (tree.has(path) ? Buffer.from(tree.get(path).bytes) : null),
    mode: (path) => tree.get(path)?.mode ?? null,
    write: (path, bytes, mode) => tree.set(path, { bytes: Buffer.from(bytes), mode: mode ?? tree.get(path)?.mode ?? 0o644 }),
    remove: (path) => tree.delete(path),
  };
  const text = (path) => (tree.has(path) ? tree.get(path).bytes.toString() : null);
  return { io, tree, text };
}

describe("the proof", () => {
  // At the merge-base src/a.mjs was older and src/b.mjs did not exist. The test passes while src/a.mjs holds "behaviour".
  const atBase = (path) => (path === "src/a.mjs" ? Buffer.from("old\n") : null);
  const runOf = (text) => async () => (String(text("src/a.mjs") ?? "").includes("behaviour") ? { exitCode: 0, timedOut: false, excerpt: "1 passed" } : { exitCode: 1, timedOut: false, excerpt: "1 failed: expected behaviour" });

  test("proven: it fails without the branch's code, and every file is back byte for byte, a file new on the branch too", async () => {
    const { io, tree, text } = fakeTree({ "src/a.mjs": "behaviour\n", "src/b.mjs": "new file\n" });
    tree.get("src/b.mjs").mode = 0o755;
    const seen = [];
    const run = runOf(text);

    const proof = await proveCanFail({ files: ["src/a.mjs", "src/b.mjs"], base: BASE, io, at: atBase, run: async () => {
      seen.push([text("src/a.mjs"), text("src/b.mjs")]);
      return run();
    } });

    assert.equal(proof.proven, true);
    assert.deepEqual(proof.record, { files: ["src/a.mjs", "src/b.mjs"], base: BASE, exitCode: 1, excerpt: "1 failed: expected behaviour" });
    assert.deepEqual(seen, [["old\n", null]], "as at the merge-base: the new file taken out");
    assert.deepEqual([text("src/a.mjs"), text("src/b.mjs"), tree.get("src/b.mjs").mode], ["behaviour\n", "new file\n", 0o755]);
  });

  test("it still passes without the branch's code: it covers behaviour that predates this branch, never a refusal", async () => {
    const { io } = fakeTree({ "src/a.mjs": "behaviour\n" });

    const proof = await proveCanFail({ files: ["src/a.mjs"], base: BASE, io, at: atBase, run: async () => ({ exitCode: 0, timedOut: false, excerpt: "1 passed" }) });

    assert.deepEqual(proof, { proven: false, predates: true });
    assert.equal(predatesText("the in-memory fake reads a widget with its parts"), "the in-memory fake reads a widget with its parts passes at once and still passes without this branch's code: it covers behaviour that predates this branch");
  });

  test("pb cannot prove it (nothing differs from the merge-base, a timeout): never the test's fault", async () => {
    const { io } = fakeTree({ "src/a.mjs": "old\n" });
    const same = await proveCanFail({ files: ["src/a.mjs"], base: BASE, io, at: atBase, run: async () => assert.fail("nothing to run") });
    const { io: io2 } = fakeTree({ "src/a.mjs": "behaviour\n" });
    const slow = await proveCanFail({ files: ["src/a.mjs"], base: BASE, io: io2, at: atBase, run: async () => ({ exitCode: 124, timedOut: true, excerpt: "" }) });

    assert.match(same.cannot, /changed no code file/);
    assert.match(slow.cannot, /timed out/);
    assert.equal(same.why ?? slow.why, undefined, "no refusal");
  });
});

describe("putting the code back", () => {
  test("a run that throws still puts every file back, and the error goes on", async () => {
    const { io, text } = fakeTree({ "src/a.mjs": "new code\n" });

    await assert.rejects(swapFiles({ io, swaps: [{ path: "src/a.mjs", before: Buffer.from("old\n") }], run: async () => {
      throw new Error("runner died");
    } }), /runner died/);
    assert.equal(text("src/a.mjs"), "new code\n");
  });

  test("a file that cannot be put back is named, never left silently changed", async () => {
    const { io } = fakeTree({ "src/a.mjs": "new code\n" });
    let writes = 0;
    const broken = { ...io, write: (path, bytes, mode) => {
      writes += 1;
      io.write(path, writes === 1 ? bytes : Buffer.from("wrong"), mode);
    } };

    await assert.rejects(swapFiles({ io: broken, swaps: [{ path: "src/a.mjs", before: Buffer.from("old\n") }], run: async () => "ran" }), (error) => error instanceof RestoreFailed && /src\/a\.mjs/.test(error.message));
  });

  test("a path outside the repo, or into .git, is never touched", async () => {
    const { io } = fakeTree({});

    for (const path of ["../outside.mjs", "/etc/hosts", ".git/config"]) {
      await assert.rejects(swapFiles({ io, swaps: [{ path, before: null }], run: async () => "ran" }), /not a file of the repo/);
    }
  });
});
