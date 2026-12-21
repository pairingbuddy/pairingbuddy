// Whether pb's own rebuild of the generated files, the commit rebuildAfterTakeIn adds after a take-in of the base, keeps a
// G:publish approval (rebuildCommitReason, shared-node/approval-carry.mjs). Pure: the facts are what git would say. The
// wiring over real git is publish.test.mjs's.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { rebuildCommitReason } from "../../shared-node/approval-carry.mjs";
import { REBUILD_SUBJECT, isGeneratedOf } from "../../shared-node/generated-files.mjs";

const SHA = "c".repeat(40);
const isGenerated = isGeneratedOf([{ outputs: ["workflows/*.js"] }]);
const rebuild = (over = {}) => ({ sha: SHA, subject: REBUILD_SUBJECT, followsTakeIn: true, files: ["workflows/code.js"], isGenerated, reproduces: () => true, ...over });

describe("rebuildCommitReason", () => {
  test("pb's rebuild right after a take-in, of generated outputs only, that its generators reproduce: part of the take-in", () => {
    assert.equal(rebuildCommitReason(rebuild()), null);
  });

  test("anything else voids the approval, with the reason", () => {
    const cases = [
      ["another subject", { subject: "feat: tweak the workflow" }, /^a new commit ccccccc came after the approval$/],
      ["no take-in before it", { followsTakeIn: false }, /^a new commit ccccccc came after the approval$/],
      ["a source beside the outputs", { files: ["workflows/code.js", "src/stage.mjs"] }, /^the rebuild commit ccccccc changes files no generator writes: src\/stage\.mjs$/],
      ["outputs written by hand", { reproduces: () => false }, /^the rebuild commit ccccccc is not what the generators make from its parent$/],
    ];
    for (const [name, over, reason] of cases) assert.match(rebuildCommitReason(rebuild(over)), reason, name);
  });

  test("the generators are run only for a commit every other fact already allows", () => {
    let ran = 0;
    const reproduces = () => {
      ran += 1;
      return true;
    };
    rebuildCommitReason(rebuild({ subject: "feat: other", reproduces }));
    rebuildCommitReason(rebuild({ files: ["src/stage.mjs"], reproduces }));

    assert.equal(ran, 0);
  });
});
