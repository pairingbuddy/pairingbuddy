// Scenario: a code defect the pull request drafter names goes on pb's fix path. The drafter reports a suspected defect as
// structured data (defects: file, line, what, why), never as prose pb would have to parse; each one is a high finding, so
// it gets a refuter, and what stands is weighed by the rework limits at G:publish. Pure tests of the shapes and rules.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { DEFECT_LENS, DEFECTS_HEADING, defectFindings, defectReworkAnswer, defectsAmbiguity, withDefectsForReview } from "../../shared-node/draft-defects.mjs";
import { isFindingId } from "../../shared-node/keys.mjs";
import { findingPrint, publishDefectDecision } from "../../shared-node/rework-limits.mjs";
import { settleLensRound } from "../../shared-node/lens-merge.mjs";

const CONTRACT = JSON.parse(readFileSync(new URL("../../contracts/schemas/draft-pull-request-result.schema.json", import.meta.url), "utf8"));
const AGENT = readFileSync(new URL("../../agents/draft-pull-request.md", import.meta.url), "utf8");

const DEFECT = { file: "src/inbox.mjs", line: 12, what: "The hook takes the shared inbox before the open session can", why: "Both read the same file and the hook runs first, so the session finds it empty." };
const OTHER = { file: "src/records.mjs", line: null, what: "Records store no working folder", why: "A later step reads the folder from the record and falls back to the current one." };

describe("the drafter's defects field", () => {
  test("the contract requires a defects list, each with file, line, what and why", () => {
    assert.ok(CONTRACT.required.includes("defects"), "defects is required, so a defect always has its own place");
    const { type, items } = CONTRACT.properties.defects;
    assert.equal(type, "array");
    assert.deepEqual([...items.required].sort(), ["file", "line", "what", "why"]);
    assert.equal(items.additionalProperties, false);
    assert.deepEqual([...items.properties.line.type].sort(), ["integer", "null"], "line is null when the drafter does not know it");
  });

  test("the drafter writes no section that tells how the run went: the body describes the change (pb gap 18)", () => {
    assert.doesNotMatch(AGENT, /in a Decisions section/, "no instruction to list pb's decisions in the body");
    assert.match(AGENT, /never how the run went/, "the drafter is told not to narrate the build");
  });

  test("the drafter agent's inline schema and instructions name the defects field", () => {
    assert.match(AGENT, /"defects":/, "the Output block lists defects");
    assert.match(AGENT, /`defects`/, "the instructions say when to fill it");
  });
});

describe("a defect as a finding", () => {
  test("each defect is a high fix-here finding of the drafter lens, with a valid finding id, its place and its claim", () => {
    const [first, second] = defectFindings([DEFECT, OTHER]);

    assert.equal(first.id, `${DEFECT_LENS}-1`);
    assert.equal(second.id, `${DEFECT_LENS}-2`);
    assert.ok(isFindingId(first.id), "a refuter's key can carry it");
    assert.equal(first.severity, "high");
    assert.equal(first.kind, "fix-here");
    assert.equal(first.where, "src/inbox.mjs:12");
    assert.equal(second.where, "src/records.mjs", "no line: the file alone");
    assert.equal(first.title, DEFECT.what);
    assert.match(first.claim, /runs first/, "the claim carries why");
    assert.equal(findingPrint(first).class, "serious", "a code defect is serious under the rework limits");
  });

  test("no defects, or a malformed list, is no finding", () => {
    assert.deepEqual(defectFindings([]), []);
    assert.deepEqual(defectFindings(undefined), []);
    assert.deepEqual(defectFindings([{ file: "", what: "x", why: "y", line: null }, { file: "a.mjs", what: " ", why: "y", line: 1 }]), []);
  });

  test("a refuter that knocks one down leaves the other standing, by the lens round's own rule", () => {
    const findings = defectFindings([DEFECT, OTHER]);
    const settled = settleLensRound({ refuting: true, uncovered: [], sent: findings }, [{ finding_id: "drafter-1", verdict: "refuted", reason: "the session reads first" }, { finding_id: "drafter-2", verdict: "survives", reason: "confirmed" }]);

    assert.deepEqual(settled.survivors.map(({ id }) => id), ["drafter-2"]);
    assert.deepEqual(settled.refuted.map(({ id }) => id), ["drafter-1"]);
  });

  test("the rework question and its answer name every defect with why, so the rework task carries them", () => {
    const findings = defectFindings([DEFECT, OTHER]);

    assert.match(defectsAmbiguity(findings), /2 likely defects/);
    assert.match(defectsAmbiguity(findings), /src\/inbox\.mjs:12/);
    assert.match(defectReworkAnswer(findings), /^Rework: /, "pb's answer is a rework, which settles as one");
    assert.match(defectReworkAnswer(findings), /hook runs first/);
    assert.match(defectReworkAnswer(findings), /falls back to the current one/);
  });
});

describe("the rework limits weigh the drafter's defects", () => {
  const prints = (...defects) => defectFindings(defects).map(findingPrint);
  const publishEntry = (found, sent) => ({ task: `Publish check ${Math.random()}`, kind: "publish", agents: 0, findings: found, sent });

  test("a fresh defect gets a rework round", () => {
    const decision = publishDefectDecision([{ task: "Build", kind: "build", agents: 40, findings: [], sent: [] }], prints(DEFECT));

    assert.equal(decision.rework.length, 1);
    assert.deepEqual(decision.left, []);
    assert.deepEqual(decision.known, []);
  });

  test("a defect an earlier publish left for the human's review is known: it holds nothing and is not noted again", () => {
    const [print] = prints(DEFECT);
    const decision = publishDefectDecision([publishEntry([print], [])], prints(DEFECT));

    assert.equal(decision.known.length, 1);
    assert.deepEqual(decision.rework, []);
    assert.deepEqual(decision.left, []);
  });

  test("a defect an earlier publish sent to a rework that the drafter finds again made no progress: it is left, with why", () => {
    const [print] = prints(DEFECT);
    const decision = publishDefectDecision([publishEntry([print], [print]), { task: "Rework 1", kind: "rework", agents: 3, findings: [], sent: [] }], prints(DEFECT));

    assert.deepEqual(decision.rework, []);
    assert.equal(decision.left.length, 1);
    assert.match(decision.left[0].reason, /found it again/);
  });

  test("past the ceiling every defect is left, with the limit's reason", () => {
    const rounds = Array.from({ length: 5 }, (_, i) => ({ task: `Rework ${i + 1}`, kind: "rework", agents: 1, findings: [], sent: [] }));
    const decision = publishDefectDecision([{ task: "Build", kind: "build", agents: 100, findings: [], sent: [] }, ...rounds], prints(DEFECT, OTHER));

    assert.deepEqual(decision.rework, []);
    assert.equal(decision.left.length, 2);
    assert.match(decision.left[0].reason, /5 rework rounds/);
  });
});

// Past the rework limits pb writes the likely defects left for review into the draft's body itself, so no draft is
// written again only to list them.
describe("the likely defects pb lists in the body for review", () => {
  const BODY = "## Summary\n\nAdds the export button.\n\n## Verification\n\nThe full suite passed.\n";
  const A = { gist: "The timer outlives the session (src/f.mjs:3)" };
  const B = { gist: "The lock file is never removed (src/e.mjs:3)" };

  test("each defect is one line of a section of its own, after the body", () => {
    const listed = withDefectsForReview(BODY, [A, B]);

    assert.ok(listed.startsWith(BODY.trimEnd()), "the drafter's body stands as it was");
    assert.match(listed, new RegExp(`${DEFECTS_HEADING}\\n\\n- The timer outlives the session \\(src/f\\.mjs:3\\)\\n- The lock file is never removed \\(src/e\\.mjs:3\\)\\n$`));
  });

  test("writing it again replaces the section, never adds a second one", () => {
    const again = withDefectsForReview(withDefectsForReview(BODY, [A]), [A, B]);

    assert.equal(again.split(DEFECTS_HEADING).length, 2, "one section");
    assert.equal(again.match(/timer outlives/g).length, 1, "each defect once");
    assert.match(again, /lock file is never removed/);
  });

  test("a defect the drafter's own text already names is not listed again", () => {
    const named = `${BODY}\n## Decisions\n\n- Left for review: ${A.gist}\n`;

    const listed = withDefectsForReview(named, [A, B]);

    assert.equal(listed.match(/timer outlives/g).length, 1);
    assert.match(listed, /lock file is never removed/);
  });

  test("with nothing to list the body is left as it was", () => {
    assert.equal(withDefectsForReview(BODY, []), BODY);
    assert.equal(withDefectsForReview(named(), [A]), named());
    function named() {
      return `${BODY}\n- ${A.gist}\n`;
    }
  });
});
