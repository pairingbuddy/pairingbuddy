// What a G:publish approval binds (staleBindingReason, draftBinding in shared-node/gates.mjs), with no repo. The CLI wiring
// (each part read from the repo, the stale approval voided) is publish.test.mjs's and publish-b.test.mjs's.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { draftBinding, staleBindingReason, voidPublish } from "../../shared-node/gates.mjs";

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const draft = { title: "feat: add export button", labels: ["a"], coordination: null };
const binding = (over = {}) => ({ headSha: HEAD, base: "main", target: "main", bodyHash: "body-1", ...draftBinding(draft), ...over });

describe("publish-approval-binding", () => {
  test("an approval of the current HEAD, body, draft, base and target stands", () => {
    assert.equal(staleBindingReason(binding(), binding()), null);
  });

  test("refuses-approval-bound-to-other-head-body-base-or-target, title, labels or coordination: each change is named", () => {
    const cases = [
      [{ headSha: OTHER }, /HEAD moved from bbbbbbb to aaaaaaa/],
      [{ bodyHash: "body-0" }, /run\/pr-body\.md changed/],
      [{ base: "elsewhere" }, /base changed from elsewhere to main/],
      [{ target: "integration" }, /target changed from integration to main/],
      [draftBinding({ ...draft, title: "feat: something else entirely" }), /the PR title changed/],
      [draftBinding({ ...draft, labels: ["a", "sneaky"] }), /the PR labels changed/],
      [draftBinding({ ...draft, coordination: "Merge after #2." }), /the coordination comment changed/],
    ];
    for (const [was, reason] of cases) {
      const stale = staleBindingReason(binding(was), binding());

      assert.match(stale, /^the G:publish approval no longer holds: /);
      assert.match(stale, reason);
    }
  });

  test("every change is listed, joined", () => {
    const stale = staleBindingReason(binding({ headSha: OTHER, bodyHash: "body-0" }), binding());

    assert.match(stale, /HEAD moved .* and run\/pr-body\.md changed/);
  });

  test("a record with no binding to HEAD or the body does not stand", () => {
    assert.match(staleBindingReason({ source: "auto" }, binding()), /carries no binding to HEAD or run\/pr-body\.md/);
  });

  // Live, 2026-12-17: a clean take-in of the base moved HEAD under an approved unit, and the human was asked to approve
  // the same pull request again. What they approved is the title, the body and the unit's own change: a clean merge of
  // the base changes none of them.
  describe("a clean take-in of the base", () => {
    const CHANGE = "change-1";
    const approved = (over = {}) => binding({ headSha: OTHER, changeId: CHANGE, ...over });
    const clean = { clean: true, suiteGreen: true };

    test("keeps the approval: no conflicts, the same change, a green suite on the new HEAD", () => {
      assert.equal(staleBindingReason(approved(), binding({ changeId: CHANGE }), clean), null);
    });

    test("voids it, with the reason, when anything else moved HEAD or the suite is not green", () => {
      const cases = [
        ["conflicts a Mend resolved", { clean: false, why: "the base merge ccccccc left conflicts for a Mend", suiteGreen: true }, CHANGE, /HEAD moved from bbbbbbb to aaaaaaa: the base merge ccccccc left conflicts for a Mend/],
        ["a new commit", { clean: false, why: "a new commit ddddddd came after the approval", suiteGreen: true }, CHANGE, /a new commit ddddddd came after the approval/],
        ["a changed unit change", clean, "change-2", /the unit's own change is not the one approved/],
        ["a red or missing suite", { clean: true, suiteGreen: false }, CHANGE, /the full suite has not passed on aaaaaaa/],
        ["no facts about the move", null, CHANGE, /HEAD moved from bbbbbbb to aaaaaaa$/],
      ];
      for (const [name, move, change, reason] of cases) {
        assert.match(staleBindingReason(approved(), binding({ changeId: change }), move), reason, name);
      }
    });

    test("an approval made before the change was bound still lapses when HEAD moves", () => {
      assert.match(staleBindingReason(binding({ headSha: OTHER }), binding({ changeId: CHANGE }), clean), /HEAD moved from bbbbbbb to aaaaaaa$/);
    });

    test("a body redrafted after the merge voids it however clean the merge was", () => {
      assert.match(staleBindingReason(approved(), binding({ changeId: CHANGE, bodyHash: "body-2" }), clean), /run\/pr-body\.md changed/);
    });
  });

  test("a voided approval leaves the gates and is kept in voidedGates with its reason", () => {
    const record = { source: "human", ...binding() };
    const ledger = voidPublish({ gates: { "G:publish": record, "G:task-end": { source: "auto" } } }, "HEAD moved");

    assert.deepEqual(Object.keys(ledger.gates), ["G:task-end"]);
    assert.deepEqual(ledger.voidedGates, [{ gate: "G:publish", record, reason: "HEAD moved" }]);
  });
});
