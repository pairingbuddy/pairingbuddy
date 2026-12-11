// Guarantee 4 (real findings are fixed or accepted by the human) for the worst kind: a finding that the change can lose
// the human's work or data (a force delete, a discarded commit, a safety guard that fails open) is blocking whatever
// severity and rule the lens gave it. In T11w (2026-12-11) "branch -D force-deletes when the view has no head sha" came
// with an empty rule, was demoted to low and non-blocking, and was left as is without the human.
import { test } from "node:test";
import assert from "node:assert/strict";

import { losesWork, mergeLensReturns } from "../../shared-node/lens-merge.mjs";

const lensReturn = (name, findings) => ({ lens: { name }, result: { ambiguity: null, not_checked: null, findings } });
const merged = (findings, config = { refute: "none" }) => mergeLensReturns([lensReturn("code", findings)], config);

const LIVE = {
  rule: "",
  severity: "medium",
  kind: "risk",
  title: "branch -D force-deletes when the view has no head sha",
  claim: "mergeIncludesBranchTip returns true when view.headRefOid is missing, and unitCleanup then runs `git branch -D`, which discards any unmerged commits. This is the safety guard against deleting unmerged work, and it fails open.",
  where: "cli/pb.mjs:3050-3054, 3066",
};

test("the live finding: no rule, medium, risk, and still blocking and high", () => {
  const [finding] = merged([LIVE]).survivors;

  assert.equal(finding.blocking, true, "a finding that loses the human's work blocks");
  assert.equal(finding.severity, "high", "and is never demoted");
  assert.equal(finding.losesWork, true, "and says why it blocks");
});

test("each way of losing work or data is caught by its words", () => {
  const claims = [
    "pb runs git reset --hard and the uncommitted edits are gone",
    "the cleanup calls rm -rf on the worktree path even when it holds unpushed files",
    "the push uses --force and overwrites the remote branch",
    "keepRun overwrites the kept run of another unit",
    "the check fails open, so a missing sha lets the delete go ahead",
    "git clean -fd removes the human's untracked notes",
    "the refusal path discards the rolled-back commits",
  ];
  for (const claim of claims) {
    const [finding] = merged([{ rule: "", severity: "low", kind: "risk", title: "t", claim, where: "x.mjs:1" }]).survivors;
    assert.equal(finding.blocking, true, claim);
  }
});

test("a lens may say so itself: loses_work true blocks without the words", () => {
  const [finding] = merged([{ rule: "", severity: "low", kind: "risk", title: "the merge path", claim: "an odd path", where: "x.mjs:1", loses_work: true }]).survivors;

  assert.equal(finding.blocking, true);
  assert.equal(losesWork(finding), true);
});

test("ordinary words about values are not loss of work", () => {
  for (const claim of ["the helper discards the return value of parse", "the loop overwrites the local index variable", "the test removes a temp dir it made"]) {
    const [finding] = merged([{ rule: "", severity: "low", kind: "risk", title: "t", claim, where: "x.mjs:1" }]).survivors;
    assert.equal(finding.blocking, false, claim);
  }
});

test("an ordinary finding with no rule is still demoted", () => {
  const [finding] = merged([{ rule: "", severity: "high", kind: "fix-here", title: "a long name", claim: "the name of the helper is long", where: "x.mjs:1" }]).survivors;

  assert.equal(finding.blocking, false);
  assert.equal(finding.severity, "low");
});

test("a loses-work finding ranks first, so a cap or a refuter cut never drops it", () => {
  const ruled = (n) => ({ rule: "R", severity: "high", kind: "fix-here", title: `ruled ${n}`, claim: `claim ${n}`, where: `x.mjs:${n}` });
  const result = mergeLensReturns([lensReturn("code", [ruled(1), ruled(2), LIVE])], { refute: "none", maxFindingsPerLens: 1 });

  assert.deepEqual(result.survivors.map(({ title }) => title), [LIVE.title], "the one kept is the one that loses work");
});

test("the lens contract lets a lens say a finding loses work", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  for (const schema of ["contracts/schemas/lens-result.schema.json", "contracts/schemas/light-review-result.schema.json"]) {
    const item = JSON.parse(read(schema)).properties.findings.items;
    assert.deepEqual(item.properties.loses_work?.type, "boolean", `${schema} has loses_work`);
  }
  assert.match(read("agents/lens.md"), /"loses_work"/, "the lens agent is told about it");
});
