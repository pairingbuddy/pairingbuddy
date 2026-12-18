// A new test that passes at once is fine, but pb must prove it can fail (shared-node/mutation-proof.mjs). Live
// (2026-12-18): the safety net handed 9 behaviours back to the build; their new tests passed at once, since the code was
// already there, and pb could neither take them nor end the task. Now pb takes away the code such a test is meant to
// cover (its files as they were before that code was written), runs the test, sees it fail, and puts the code back byte
// for byte. These tests read no repo: the files, the history and the run are fakes.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { noProofTargetText, proofRefs, proofTargets, proveCanFail, RestoreFailed, swapFiles } from "../../shared-node/mutation-proof.mjs";

const TEST_TEXT = 'import { readText } from "../src/reader.mjs";\nimport { helper } from "./helper.mjs";\n';

describe("which code a passing test is meant to cover", () => {
  test("a plain RED: the code files it imports that the task changed", () => {
    const targets = proofTargets({ testFile: "tests/reader.test.mjs", testText: TEST_TEXT, taskFiles: ["src/reader.mjs", "src/writer.mjs", "tests/other.test.mjs"], testDirectories: ["tests"] });

    assert.deepEqual(targets.files, ["src/reader.mjs"]);
  });

  test("a plain RED that imports none of the task's code: all the code the task changed, so a test of a command still counts", () => {
    const targets = proofTargets({ testFile: "tests/cli.test.mjs", testText: 'import { spawnSync } from "node:child_process";\n', taskFiles: ["src/cli.mjs", "README.md"], testDirectories: ["tests"] });

    assert.deepEqual(targets.files, ["src/cli.mjs"]);
  });

  test("a plain RED when the task changed no code yet: none, and why in plain words", () => {
    const targets = proofTargets({ testFile: "tests/reader.test.mjs", testText: TEST_TEXT, taskFiles: ["README.md"], testDirectories: ["tests"] });

    assert.deepEqual(targets.files, []);
    assert.match(targets.why, /the task changed no code yet/);
  });

  test("an edge gap: the files recorded with the gap come first", () => {
    const gap = { id: "edge-1", text: "the reader skips a blank first line", from: { files: ["src/reader.mjs"] } };

    assert.deepEqual(proofTargets({ testFile: "tests/x.test.mjs", testText: "", gap, taskFiles: ["src/writer.mjs"], testDirectories: ["tests"] }).files, ["src/reader.mjs"]);
  });

  test("an edge gap with no file of its own falls back to the files the task changed", () => {
    const gap = { id: "edge-2", text: "the index keeps its order", from: {} };

    assert.deepEqual(proofTargets({ testFile: "tests/x.test.mjs", testText: TEST_TEXT, gap, taskFiles: ["src/reader.mjs", "src/index.mjs"], testDirectories: ["tests"] }).files, ["src/reader.mjs"]);
    assert.deepEqual(proofTargets({ testFile: "tests/x.test.mjs", testText: "", gap, taskFiles: ["src/index.mjs"], testDirectories: ["tests"] }).files, ["src/index.mjs"]);
  });
});

// Live (2026-12-18): the task's code was committed in earlier runs of the same task and earlier tasks of the branch. The
// safety net handed 8 gaps back, filed by an older pb with no files; each new test passed at once, and pb refused all 8
// as "the task changed no code yet", since it looked only at the current run's commits. The fallback is the branch's
// own work: the code files changed between its merge-base with its base and HEAD.
describe("a gap with no files: the code the whole branch changed", () => {
  const gap = { id: "edge-1", text: "the reader skips a blank first line", from: {} };
  const BRANCH = ["src/reader.mjs", "src/writer.mjs", "tests/reader.test.mjs", "dist/bundle.mjs", "README.md"];
  const isGenerated = (path) => path.startsWith("dist/");

  test("the current run changed nothing: the branch's code files the test imports", () => {
    const targets = proofTargets({ testFile: "tests/reader.test.mjs", testText: TEST_TEXT, gap, taskFiles: [], branchFiles: BRANCH, testDirectories: ["tests"], isGenerated });

    assert.deepEqual(targets.files, ["src/reader.mjs"]);
  });

  test("a test that imports none of them: every code file the branch changed, never a test or a generated output", () => {
    const targets = proofTargets({ testFile: "tests/cli.test.mjs", testText: "", gap, taskFiles: [], branchFiles: BRANCH, testDirectories: ["tests"], isGenerated });

    assert.deepEqual(targets.files, ["src/reader.mjs", "src/writer.mjs"]);
  });

  test("a file the gap's words name comes before the branch's, only when it is in the repo", () => {
    const named = { ...gap, text: "src/writer.mjs keeps the order; src/gone.mjs too" };
    const exists = (path) => path !== "src/gone.mjs";

    assert.deepEqual(proofTargets({ testFile: "tests/reader.test.mjs", testText: TEST_TEXT, gap: named, branchFiles: BRANCH, testDirectories: ["tests"], exists }).files, ["src/writer.mjs"]);
  });

  test("files the human named for the test or its gap come first of all", () => {
    const recorded = { ...gap, from: { files: ["src/reader.mjs"] } };

    assert.deepEqual(proofTargets({ testFile: "tests/reader.test.mjs", testText: TEST_TEXT, gap: recorded, named: ["src/writer.mjs"], branchFiles: BRANCH, testDirectories: ["tests"] }).files, ["src/writer.mjs"]);
  });

  test("no code anywhere: pb cannot find the code, which is pb's limit, not the test's fault", () => {
    const targets = proofTargets({ testFile: "tests/reader.test.mjs", testText: TEST_TEXT, gap, taskFiles: [], branchFiles: ["README.md", "tests/reader.test.mjs"], testDirectories: ["tests"] });

    assert.deepEqual(targets.files, []);
    assert.equal(targets.cannot, true);
    assert.match(targets.why, /pb could not find the code/);
  });
});

describe("pb's own limit is one stop, naming every test it hits", () => {
  test("the stop names each test and its gap, and how the human unblocks it", () => {
    const text = noProofTargetText([{ id: "t1", gap: "edge-1" }, { id: "t2", gap: null }], "! pb human proof-files");

    assert.match(text, /pb could not find the code to take away for these tests: t1 \(edge-1\), t2/);
    assert.match(text, /! pb human proof-files <test or gap id> <file>/);
    assert.match(text, /pb human edge-test/);
  });
});

describe("the state before the code was written", () => {
  const S = "a".repeat(40);
  const FIRST = "b".repeat(40);

  test("an edge gap: before the commit of the step that handed it back, then before the task", () => {
    const gap = { id: "edge-1", text: "x", from: { key: "code-safety-net.fix.-.r1.a1" } };
    const checkpoints = [{ key: "code-safety-net.fix.-.r1.a1", committed: true, sha: S }];

    const refs = proofRefs({ gap, checkpoints, commits: [FIRST, S] });

    assert.deepEqual(refs.map(({ ref }) => ref), [`${S}^`, `${FIRST}^`]);
    assert.match(refs[0].what, /before aaaaaaaaaaaa, the commit that wrote it/);
    assert.match(refs[1].what, /before the task/);
  });

  test("a plain RED: before the task; with no commit of the task, none", () => {
    assert.deepEqual(proofRefs({ gap: null, checkpoints: [], commits: [FIRST] }).map(({ ref }) => ref), [`${FIRST}^`]);
    assert.deepEqual(proofRefs({ gap: null, checkpoints: [], commits: [] }), []);
  });

  test("last of all, the branch's merge-base with its base: the state before the branch's work", () => {
    const BASE = "c".repeat(40);
    const gap = { id: "edge-1", text: "x", from: {} };

    const refs = proofRefs({ gap, checkpoints: [], commits: [], mergeBase: BASE });

    assert.deepEqual(refs.map(({ ref }) => ref), [BASE]);
    assert.match(refs[0].what, /before this branch's work/);
    assert.deepEqual(proofRefs({ gap: null, commits: [FIRST], mergeBase: BASE }).map(({ ref }) => ref), [`${FIRST}^`, BASE]);
  });
});

// An in-memory tree: path -> { bytes, mode }. Each call is logged, so a test can see what was written.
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

describe("taking the code away and putting it back", () => {
  test("the files hold their before-state while the test runs, and are byte for byte as they were after", async () => {
    const { io, text } = fakeTree({ "src/a.mjs": "new code\n", "src/b.mjs": "new file\n" });
    const seen = [];

    const out = await swapFiles({ io, swaps: [{ path: "src/a.mjs", before: Buffer.from("old code\n") }, { path: "src/b.mjs", before: null }], run: async () => {
      seen.push([text("src/a.mjs"), text("src/b.mjs")]);
      return "ran";
    } });

    assert.equal(out, "ran");
    assert.deepEqual(seen, [["old code\n", null]], "a file new since then is taken out");
    assert.deepEqual([text("src/a.mjs"), text("src/b.mjs")], ["new code\n", "new file\n"]);
  });

  test("a run that throws still puts every file back, and the error goes on", async () => {
    const { io, text } = fakeTree({ "src/a.mjs": "new code\n" });

    await assert.rejects(swapFiles({ io, swaps: [{ path: "src/a.mjs", before: Buffer.from("old\n") }], run: async () => {
      throw new Error("runner died");
    } }), /runner died/);
    assert.equal(text("src/a.mjs"), "new code\n");
  });

  test("a file the run changed again is put back once more, and checked", async () => {
    const { io, text } = fakeTree({ "src/a.mjs": "new code\n" });
    let writes = 0;
    const flaky = { ...io, write: (path, bytes, mode) => {
      writes += 1;
      io.write(path, writes === 2 ? Buffer.from("half written") : bytes, mode);
    } };

    await swapFiles({ io: flaky, swaps: [{ path: "src/a.mjs", before: Buffer.from("old\n") }], run: async () => "ran" });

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

    for (const path of ["../outside.mjs", "/etc/hosts", ".git/config", "src/../../x.mjs"]) {
      await assert.rejects(swapFiles({ io, swaps: [{ path, before: null }], run: async () => "ran" }), /not a file of the repo/);
    }
  });
});

describe("the proof", () => {
  const FIRST = "b".repeat(40);
  const history = (states) => (ref, path) => (Object.hasOwn(states, ref) && Object.hasOwn(states[ref], path) ? Buffer.from(states[ref][path]) : null);
  // A run that fails while src/a.mjs lacks the line "behaviour".
  const runOf = (text) => async () => (String(text("src/a.mjs") ?? "").includes("behaviour") ? { exitCode: 0, timedOut: false, excerpt: "1 passed" } : { exitCode: 1, timedOut: false, excerpt: "1 failed: expected behaviour" });

  test("proven: the test fails with its code as before, and the code is back after", async () => {
    const { io, text } = fakeTree({ "src/a.mjs": "behaviour\n" });

    const proof = await proveCanFail({ files: ["src/a.mjs"], refs: [{ ref: `${FIRST}^`, what: "before the task" }], io, at: history({ ["c".repeat(40)]: { "src/a.mjs": "old\n" } }), resolve: () => "c".repeat(40), run: runOf(text) });

    assert.equal(proof.proven, true);
    assert.deepEqual(proof.files, ["src/a.mjs"]);
    assert.equal(proof.ref, "c".repeat(40));
    assert.equal(proof.mutation, "before");
    assert.match(proof.excerpt, /expected behaviour/);
    assert.equal(text("src/a.mjs"), "behaviour\n");
  });

  test("not proven: it still passes with the code as before, so it does not test that behaviour", async () => {
    const { io, text } = fakeTree({ "src/a.mjs": "behaviour\n" });

    const proof = await proveCanFail({ files: ["src/a.mjs"], refs: [{ ref: `${FIRST}^`, what: "before the task" }], io, at: history({ [`${FIRST}^`]: { "src/a.mjs": "behaviour, old\n" } }), resolve: (ref) => ref, run: runOf(text) });

    assert.equal(proof.proven, false);
    assert.match(proof.why, /still passes with src\/a\.mjs put back as it was before the task/);
  });

  test("the next state before is tried when the first one leaves the test passing", async () => {
    const { io, text } = fakeTree({ "src/a.mjs": "behaviour\n" });
    const refs = [{ ref: "s^", what: "before s" }, { ref: "f^", what: "before the task" }];

    const proof = await proveCanFail({ files: ["src/a.mjs"], refs, io, at: history({ "s^": { "src/a.mjs": "behaviour, s\n" }, "f^": { "src/a.mjs": "old\n" } }), resolve: (ref) => ref, run: runOf(text) });

    assert.equal(proof.proven, true);
    assert.equal(proof.what, "before the task");
  });

  test("with no state before at all, pb takes the files out instead, and says so", async () => {
    const { io, text } = fakeTree({ "src/a.mjs": "behaviour\n" });

    const proof = await proveCanFail({ files: ["src/a.mjs"], refs: [], io, at: () => null, resolve: () => null, run: runOf(text) });

    assert.equal(proof.proven, true);
    assert.equal(proof.mutation, "deleted");
    assert.equal(text("src/a.mjs"), "behaviour\n");
  });

  test("a timeout is no proof", async () => {
    const { io } = fakeTree({ "src/a.mjs": "behaviour\n" });

    const proof = await proveCanFail({ files: ["src/a.mjs"], refs: [], io, at: () => null, resolve: () => null, run: async () => ({ exitCode: 124, timedOut: true, excerpt: "timed out" }) });

    assert.equal(proof.proven, false);
    assert.match(proof.why, /timed out/);
  });

  test("a file new on the branch is taken out while the test runs, and put back byte for byte", async () => {
    const { io, text, tree } = fakeTree({ "src/a.mjs": "behaviour\n" });
    tree.get("src/a.mjs").mode = 0o755;

    const proof = await proveCanFail({ files: ["src/a.mjs"], refs: [{ ref: "base", what: "before this branch's work" }], io, at: () => null, resolve: (ref) => ref, run: runOf(text) });

    assert.equal(proof.proven, true);
    assert.equal(proof.ref, "base");
    assert.equal(text("src/a.mjs"), "behaviour\n");
    assert.equal(tree.get("src/a.mjs").mode, 0o755);
  });

  test("two states before that are one commit run the test once", async () => {
    const { io } = fakeTree({ "src/a.mjs": "behaviour\n" });
    let runs = 0;

    await proveCanFail({ files: ["src/a.mjs"], refs: [{ ref: "f^", what: "before the task" }, { ref: "base", what: "before this branch's work" }], io, at: () => Buffer.from("old\n"), resolve: () => "c".repeat(40), run: async () => {
      runs += 1;
      return { exitCode: 0, timedOut: false, excerpt: "" };
    } });

    assert.equal(runs, 1);
  });

  test("no file to take away: not proven, with the reason", async () => {
    const { io } = fakeTree({});

    const proof = await proveCanFail({ files: ["src/gone.mjs"], refs: [], io, at: () => null, resolve: () => null, run: async () => assert.fail("nothing to run") });

    assert.equal(proof.proven, false);
    assert.match(proof.why, /none of src\/gone\.mjs is in the tree/);
    assert.equal(proof.cannot, true, "pb's own limit: no try of the test can mend it");
  });
});
