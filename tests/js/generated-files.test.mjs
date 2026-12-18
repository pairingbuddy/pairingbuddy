// The rules for generated files (git-config.json "generated"): which files a generator writes, how a base merge's
// conflicts split between pb (generated outputs, rebuilt by their generator) and the Mend (everything else), and which
// changed files a Mend's commit takes. Pure: no repo. The wiring over real git is generated-files-cli.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { GeneratedRefused, generatorFailedSuite, generatorsOf, isGeneratedOf, mendSweep, mergeSplit, takeInRebuildDue } from "../../shared-node/generated-files.mjs";

const BUILD = { command: "node scripts/build.mjs", check: "node scripts/build.mjs --check", outputs: ["workflows/*.js"] };
const entry = (path, index = " ", worktree = "M") => ({ index, worktree, path });

describe("generatorsOf", () => {
  test("no generated key: no generator", () => {
    assert.deepEqual(generatorsOf({ remote: "origin" }), []);
    assert.deepEqual(generatorsOf(null), []);
  });

  test("each generator's command and check are split into words, its outputs kept as globs", () => {
    assert.deepEqual(generatorsOf({ generated: [BUILD] }), [{ command: ["node", "scripts/build.mjs"], check: ["node", "scripts/build.mjs", "--check"], outputs: ["workflows/*.js"] }]);
  });

  test("the check is optional: with none, the generator always runs", () => {
    assert.equal(generatorsOf({ generated: [{ command: "make gen", outputs: ["gen/**"] }] })[0].check, null);
  });

  for (const [why, generated] of [
    ["not a list", { command: "x", outputs: ["a"] }],
    ["no command", [{ outputs: ["a"] }]],
    ["an empty command", [{ command: "  ", outputs: ["a"] }]],
    ["no outputs", [{ command: "x" }]],
    ["an empty output list", [{ command: "x", outputs: [] }]],
    ["an output that is no string", [{ command: "x", outputs: [3] }]],
    ["a check that is no string", [{ command: "x", check: ["x"], outputs: ["a"] }]],
  ]) {
    test(`refused: ${why}`, () => {
      assert.throws(() => generatorsOf({ generated }), GeneratedRefused);
    });
  }
});

describe("isGeneratedOf", () => {
  test("a path one generator's output glob matches is generated; any other path is not", () => {
    const isGenerated = isGeneratedOf(generatorsOf({ generated: [BUILD] }));
    assert.equal(isGenerated("workflows/code-tdd.js"), true);
    assert.equal(isGenerated("workflows-src/stages/code-tdd.mjs"), false);
    assert.equal(isGenerated("contracts/stages.json"), false);
  });

  test("no generator: nothing is generated", () => {
    assert.equal(isGeneratedOf([])("workflows/code-tdd.js"), false);
  });
});

describe("mergeSplit", () => {
  const isGenerated = (path) => path.startsWith("workflows/");

  test("generated files go to pb, sources to the Mend", () => {
    const split = mergeSplit({ conflicted: ["contracts/stages.json", "workflows/a.js", "workflows/b.js"], resolved: [], isGenerated });
    assert.deepEqual(split, { generated: ["workflows/a.js", "workflows/b.js"], mend: ["contracts/stages.json"] });
  });

  // Live, 2026-12-17: each base merge into PR 159 left 20 to 28 files for its Mend, most of them files no commit of the
  // unit's own ever changed (an earlier merge's resolution was all that differed). Those take the base's side by rule.
  test("a conflicted file no commit of the unit's own changed takes the base's side: only the unit's own files go to the Mend", () => {
    const split = mergeSplit({ conflicted: ["src/unit.mjs", "src/base-only.mjs", "workflows/a.js", "CHANGELOG.md"], resolved: ["CHANGELOG.md"], isGenerated, unitFiles: ["src/unit.mjs", "workflows/a.js"] });
    assert.deepEqual(split, { generated: ["workflows/a.js"], baseSide: ["src/base-only.mjs"], mend: ["src/unit.mjs"] });
  });

  test("only generated files conflicting: no Mend at all", () => {
    assert.deepEqual(mergeSplit({ conflicted: ["workflows/a.js"], resolved: [], isGenerated }).mend, []);
  });

  test("a file pb resolved already (a CHANGELOG) is neither generated nor the Mend's", () => {
    const split = mergeSplit({ conflicted: ["CHANGELOG.md", "workflows/a.js", "README.md"], resolved: ["CHANGELOG.md"], isGenerated });
    assert.deepEqual(split, { generated: ["workflows/a.js"], mend: ["README.md"] });
  });
});

describe("mendSweep", () => {
  const isGenerated = (path) => path.startsWith("workflows/");

  test("while the resolution is uncommitted: every tracked change and every generated output go in", () => {
    const entries = [entry("contracts/stages.json"), entry("workflows/a.js"), entry("workflows/new.js", "?", "?"), entry("shared-node/x.mjs")];
    assert.deepEqual(mendSweep({ entries, isGenerated, resolving: true }), { commit: ["contracts/stages.json", "workflows/a.js", "shared-node/x.mjs", "workflows/new.js"], left: [] });
  });

  test("an untracked file that is no generated output is never swept: it is named as left", () => {
    const entries = [entry("contracts/stages.json"), entry("scratch.txt", "?", "?")];
    assert.deepEqual(mendSweep({ entries, isGenerated, resolving: true }), { commit: ["contracts/stages.json"], left: ["scratch.txt"] });
  });

  test("pb's state directory and the files pb keeps itself (the plan) are never swept nor named", () => {
    const entries = [entry("contracts/stages.json"), entry(".pairingbuddy/run/unit.json", "?", "?"), entry("docs/plan.md")];
    assert.deepEqual(mendSweep({ entries, isGenerated, resolving: true, exclude: ["docs/plan.md"] }), { commit: ["contracts/stages.json"], left: [] });
  });

  test("with the resolution committed already: only the generated outputs go in, any other change is named as left", () => {
    const entries = [entry("workflows/a.js"), entry("app.mjs")];
    assert.deepEqual(mendSweep({ entries, isGenerated, resolving: false }), { commit: ["workflows/a.js"], left: ["app.mjs"] });
  });

  test("a clean tree: nothing to commit and nothing left", () => {
    assert.deepEqual(mendSweep({ entries: [], isGenerated, resolving: true }), { commit: [], left: [] });
  });
});

// After any take-in of the base (live, 2026-12-18: T8b, T9a and T9b each took the base in clean, git merged workflows/*.js
// as text, nothing rebuilt them, and every next task started on a red suite it never caused).
describe("takeInRebuildDue", () => {
  const ready = { generators: [BUILD], marked: 0, clean: true, onBranch: true, stageActive: false, mayHeal: true, tookIn: true, holdsBaseMerge: true };

  test("a take-in just made, on a clean tree on the unit's branch: the generators rebuild", () => {
    assert.equal(takeInRebuildDue(ready), true);
  });

  test("no take-in now, but the unit holds a past base merge: rebuilt too, so a unit red from an earlier clean take-in heals", () => {
    assert.equal(takeInRebuildDue({ ...ready, tookIn: false }), true);
  });

  test("no take-in now and no base merge: nothing a merge could have left stale", () => {
    assert.equal(takeInRebuildDue({ ...ready, tookIn: false, holdsBaseMerge: false }), false);
  });

  // Healing adds a commit, so only where none can surprise a run: between tasks, or at a code task's start. Inside a run
  // past its start (a publish run on its approved tree, a code run between its stages) only a take-in it made rebuilds.
  test("inside a run past its start, a take-in it made rebuilds but nothing heals", () => {
    assert.equal(takeInRebuildDue({ ...ready, mayHeal: false, tookIn: false }), false);
    assert.equal(takeInRebuildDue({ ...ready, mayHeal: false }), true);
  });

  for (const [why, over] of [
    ["no generator declared", { generators: [] }],
    ["conflict markers left: the Mend's commit rebuilds once the sources are resolved", { marked: 2 }],
    ["a dirty tree", { clean: false }],
    ["HEAD off the unit's branch", { onBranch: false }],
    ["a stage running", { stageActive: true }],
  ]) {
    test(`not now: ${why}`, () => {
      assert.equal(takeInRebuildDue({ ...ready, ...over }), false);
    });
  }
});

describe("generatorFailedSuite", () => {
  test("a failed generator is a failed suite at HEAD that names it, so the unit's next step is a Mend", () => {
    const failed = [{ command: "node scripts/build.mjs", exitCode: 1, excerpt: "build: workflows-src/a.mjs: SyntaxError" }];
    assert.deepEqual(generatorFailedSuite({ failed, head: "abc1234" }), {
      passed: false,
      head: "abc1234",
      generator: true,
      failing: [{ runner: "generator", exitCode: 1, timedOut: false, durationMs: null, failures: ["node scripts/build.mjs"], excerpt: "build: workflows-src/a.mjs: SyntaxError" }],
    });
  });
});

// A unit can live in its own worktree while the root checkout keeps the run state (unit-git-cwd.mjs). Its generators must
// run there, where its outputs are read and staged, never in the root checkout. Static: every generator or check pb
// spawns runs in unitGitCwd(root), or in the throwaway worktree approval-carry.mjs makes to check a rebuild (`at`).
test("every generator pb runs runs in the unit's own worktree", () => {
  const sources = ["../../cli/pb.mjs", "../../shared-node/approval-carry.mjs"].map((file) => readFileSync(new URL(file, import.meta.url), "utf8"));
  const spawns = sources.flatMap((source) => [...source.matchAll(/spawnSync\((?:check|command)\[0\][^\n]*?cwd: ([^,}]+)/g)].map((match) => match[1].trim()));

  assert.ok(spawns.length >= 4, `the generator spawns are found (${spawns.length})`);
  assert.deepEqual(spawns.filter((cwd) => !["unitGitCwd(root)", "at"].includes(cwd)), []);
});
