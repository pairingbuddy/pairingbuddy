// A Mend task names the merge whose conflicts are open now, never an earlier one (live, 2026-12-16: the base moved, the
// task end merged it, and pb run open merged it again; the Mend still named the first merge while the conflicts it had to
// resolve were the second's). The rules, with no repo; unit-end-routes.test.mjs runs them through pb over real git.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { replaceTask } from "../../shared-node/plan-text.mjs";
import { conflictMendTask, freshMendTask, freshSuiteMendTask, mendTask, openOnTheirOwn } from "../../shared-node/unit-end.mjs";

const OLD = { sha: "3f556b5".padEnd(40, "0"), target: "origin/main", files: ["CHANGELOG.md"] };
const NOW = { sha: "dc12f00".padEnd(40, "1"), target: "origin/main", files: ["CHANGELOG.md"] };

describe("freshMendTask", () => {
  test("a Mend naming an earlier merge is written for the merge open now, keeping its number and unit", () => {
    const stale = conflictMendTask("T8a Export", 1, OLD).title;
    assert.deepEqual(freshMendTask(stale, NOW), conflictMendTask("T8a Export", 1, NOW));
  });

  test("a Mend already naming the merge open now needs nothing", () => {
    assert.equal(freshMendTask(conflictMendTask("T8a", 2, NOW).title, NOW), null);
  });

  test("a task that is no conflict Mend is never rewritten", () => {
    assert.equal(freshMendTask("Mend 1 in T8a: the full suite fails at HEAD 3f556b5", NOW), null);
    assert.equal(freshMendTask("Task 3: Add the export", NOW), null);
  });

  test("a Mend naming a merge whose markers are still there is that merge's own task, not a stale one", () => {
    assert.equal(freshMendTask(conflictMendTask("T8a", 1, OLD).title, NOW, { open: [OLD, NOW] }), null);
  });
});

describe("openOnTheirOwn", () => {
  test("an older merge whose marked files a newer merge marked again is the newer one's to resolve", () => {
    assert.deepEqual(openOnTheirOwn([OLD, NOW]), [NOW]);
  });

  test("an older merge with a file of its own still marked stays open", () => {
    const older = { ...OLD, files: ["CHANGELOG.md", "src/a.mjs"] };
    assert.deepEqual(openOnTheirOwn([older, NOW]), [older, NOW]);
  });
});

describe("freshSuiteMendTask", () => {
  const failing = [{ runner: "unit", exitCode: 1, timedOut: false, failures: ["t1"], excerpt: "" }];
  const at = (head) => ({ head: head.padEnd(40, "0"), failing });

  test("a suite Mend naming an earlier HEAD is written for the HEAD the suite fails at now, keeping its number", () => {
    assert.deepEqual(freshSuiteMendTask(mendTask("T8a", 2, at("aaaaaaa")).title, at("bbbbbbb")), mendTask("T8a", 2, at("bbbbbbb")));
  });

  test("a suite Mend already naming this HEAD, or a conflict Mend, is left alone", () => {
    assert.equal(freshSuiteMendTask(mendTask("T8a", 1, at("bbbbbbb")).title, at("bbbbbbb")), null);
    assert.equal(freshSuiteMendTask(conflictMendTask("T8a", 1, OLD).title, at("bbbbbbb")), null);
  });
});

describe("replaceTask", () => {
  const plan = (task) => ["## Unit", "", "- [x] **Task 1**", "", "  Done.", "", ...task, "", "- [ ] **Task 2**", "", "  Next.", ""].join("\n");

  test("the task's box and body are replaced, the tasks around it kept", () => {
    const stale = conflictMendTask("Unit", 1, OLD).text;
    const fresh = conflictMendTask("Unit", 1, NOW).text;
    const text = plan(stale.replace(/\n+$/, "").split("\n"));
    assert.equal(replaceTask(text, conflictMendTask("Unit", 1, OLD).title, fresh), plan(fresh.replace(/\n+$/, "").split("\n")));
  });

  test("the last task of the plan is replaced up to the end", () => {
    const text = ["## Unit", "", "- [ ] **Old**", "", "  Old body.", ""].join("\n");
    assert.equal(replaceTask(text, "Old", "- [ ] **New**\n\n  New body.\n"), ["## Unit", "", "- [ ] **New**", "", "  New body.", ""].join("\n"));
  });

  test("a task under the next heading is not part of the one replaced", () => {
    const text = ["## A", "", "- [ ] **Old**", "  Old body.", "## B", "- [ ] **Other**"].join("\n");
    assert.equal(replaceTask(text, "Old", "- [ ] **New**"), ["## A", "", "- [ ] **New**", "## B", "- [ ] **Other**"].join("\n"));
  });

  test("a title no box has leaves the text as it is", () => {
    assert.equal(replaceTask("## A\n\n- [ ] **One**\n", "Two", "- [ ] **New**"), "## A\n\n- [ ] **One**\n");
  });
});
