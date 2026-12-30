// The rules for generated files (git-config.json "generated"): which files a generator writes, how a base merge's
// conflicts split between pb (generated outputs, rebuilt by their generator) and the Mend (everything else), and which
// changed files a Mend's commit takes. Pure: no repo. The wiring over real git is generated-files-cli.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { GeneratedRefused, generatorFailedSuite, generatorsOf, isGeneratedOf, mendSweep, mergeSplit, rebuildDue } from "../../shared-node/generated-files.mjs";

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

  // Live: a resolution renamed a migration into a new file, the commit left it out, and the committed tree imported a
  // module it did not have. A file the resolution created is part of it.
  test("an untracked file the resolution created goes in with it", () => {
    const entries = [entry("contracts/stages.json"), entry("orders/002-add-widgets.mjs", "?", "?")];
    assert.deepEqual(mendSweep({ entries, isGenerated, resolving: true }), { commit: ["contracts/stages.json", "orders/002-add-widgets.mjs"], left: [] });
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
// as text, nothing rebuilt them, and every next task started on a red suite it never caused), and before any full suite
// (live, 2026-12-18: T8c's safety net, mid-task with no take-in, failed the sync check three times and parked).
describe("rebuildDue", () => {
  const ready = { generators: [BUILD], marked: 0, clean: true, onBranch: true, tookIn: true, settling: false };

  test("a take-in just made, on a clean tree on the unit's branch: the generators rebuild", () => {
    assert.equal(rebuildDue(ready), true);
  });

  test("a full suite about to run, mid-task with no take-in: the generators rebuild first", () => {
    assert.equal(rebuildDue({ ...ready, tookIn: false, settling: true }), true);
  });

  test("neither a take-in nor a full suite: nothing rebuilds", () => {
    assert.equal(rebuildDue({ ...ready, tookIn: false }), false);
  });

  for (const [why, over] of [
    ["no generator declared", { generators: [] }],
    ["conflict markers left: the Mend's commit rebuilds once the sources are resolved", { marked: 2 }],
    ["a dirty tree: the outputs may follow sources not committed yet", { clean: false }],
    ["HEAD off the unit's branch", { onBranch: false }],
  ]) {
    test(`not now: ${why}`, () => {
      assert.equal(rebuildDue({ ...ready, ...over }), false);
      assert.equal(rebuildDue({ ...ready, ...over, tookIn: false, settling: true }), false);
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
// spawns runs in unitGitCwd(root).
test("every generator pb runs runs in the unit's own worktree", () => {
  const source = readFileSync(new URL("../../cli/pb.mjs", import.meta.url), "utf8");
  const spawns = [...source.matchAll(/spawnSync\((?:check|command)\[0\][^\n]*?cwd: ([^,}]+)/g)].map((match) => match[1].trim());

  assert.ok(spawns.length >= 3, `the generator spawns are found (${spawns.length})`);
  assert.deepEqual(spawns.filter((cwd) => cwd !== "unitGitCwd(root)"), []);
});
