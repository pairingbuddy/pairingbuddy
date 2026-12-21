// What a stage with a fix loop hands the next stage: the result its last kept fix made, never the producer's return from
// before the fix. Live, a Mend (2026-12-16): the enumerator was asked twice (round 2), its first fix was round 2 too, the
// tie went to the enumerator by file name, and the build wrote all 8 pre-fix test cases where the fixed scenarios kept 2.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

import { handedOnProblem } from "../../shared-node/handoffs.mjs";
import { newestDraftKey } from "../../shared-node/pr-lint-run.mjs";
import { keptIntakeReturn, standingScenariosKey } from "../../shared-node/stage-run.mjs";
import { currentVersionKey, droppedCaseRowIds, isStandingScenarios, newestKeyAmong } from "../../shared-node/standing-scenarios.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const ledgerAt = (stage, attempt) => ({ stage: { name: "code-tdd", status: "active", attempt: 1 }, stages: [{ name: stage, status: "done", attempt }] });

describe("the current version of an artifact, which every gate judges", () => {
  const INTAKE = { name: "intake", attempt: 2 };
  const ORIGINAL = "intake.classify-task.-.r1.a2";
  const FIX = "intake.fix.g1.r2.a2";

  test("the original return while no fix was kept", () => {
    assert.equal(currentVersionKey([`${ORIGINAL}.json`], INTAKE, {}), ORIGINAL);
  });

  test("the kept fix once one replaced the original", () => {
    assert.equal(currentVersionKey([`${ORIGINAL}.json`, `${FIX}.json`], INTAKE, {}), FIX);
  });

  test("a fix the ledger rolled back is never the current version", () => {
    const ledger = { fixes: { rollbacks: [{ key: FIX }] } };

    assert.equal(currentVersionKey([`${ORIGINAL}.json`, `${FIX}.json`], INTAKE, ledger), ORIGINAL);
  });
});

describe("the scenarios that stand after a fix loop", () => {
  test("the kept fix outranks an enumerator return of the same round (the live tie)", () => {
    const files = ["code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1.json", "code-scenarios.enumerate-scenarios-and-test-cases.-.r2.a1.json", "code-scenarios.fix.g1.r2.a1.json"];

    assert.equal(newestKeyAmong(files, isStandingScenarios(ledgerAt("code-scenarios", 1))), "code-scenarios.fix.g1.r2.a1");
  });

  test("the kept fix outranks an enumerator return of a later round", () => {
    const files = ["code-scenarios.enumerate-scenarios-and-test-cases.-.r3.a1.json", "code-scenarios.fix.g1.r2.a1.json"];

    assert.equal(newestKeyAmong(files, isStandingScenarios(ledgerAt("code-scenarios", 1))), "code-scenarios.fix.g1.r2.a1");
  });

  test("a later attempt's enumerator return still outranks an earlier attempt's fix", () => {
    const files = ["code-scenarios.fix.g1.r2.a1.json", "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a2.json"];

    assert.equal(newestKeyAmong(files, isStandingScenarios(ledgerAt("code-scenarios", 2))), "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a2");
  });
});

// Every stage whose fix loop rewrites an artifact, with the producer that made the first version and the reader the next
// stage takes it through. Each fixture has the producer asked again up to round 3 and the kept fix at round 2.
const FAMILY = [
  { stage: "intake", producer: "classify-task", read: (dir) => keptIntakeReturn(dir, 1)?.content },
  { stage: "code-scenarios", producer: "enumerate-scenarios-and-test-cases", read: (dir) => readKey(dir, standingScenariosKey(dir, ledgerAt("code-scenarios", 1))) },
  { stage: "code-spike-document", producer: "document-spike", read: (dir) => readKey(dir, newestDraftKey(dir, { name: "code-spike-document", attempt: 1 }, null, ["document-spike", "fix"])?.pbKey) },
  { stage: "pr-draft", producer: "draft-pull-request", read: (dir) => readKey(dir, newestDraftKey(dir, { name: "pr-draft", attempt: 1 })?.pbKey) },
];

const readKey = (dir, pbKey) => (pbKey == null ? null : JSON.parse(readFileSync(join(dir, `${pbKey}.json`), "utf8")));

function artifactsWith(stage, producer) {
  const dir = mkdtempSync(join(tmpdir(), "pb-stage-result-"));
  const write = (pbKey, version) => writeFileSync(join(dir, `${pbKey}.json`), JSON.stringify({ pb_key: pbKey, version }));
  for (const round of [1, 2, 3]) write(`${stage}.${producer}.-.r${round}.a1`, `pre-fix r${round}`);
  write(`${stage}.fix.g1.r2.a1`, "fixed");
  return dir;
}

describe("every stage with an artifact fix loop hands the next stage its fixed result", () => {
  for (const { stage, producer, read } of FAMILY) {
    test(`${stage}: the next stage reads the kept fix, not the ${producer} return before it`, () => {
      assert.equal(read(artifactsWith(stage, producer))?.version, "fixed");
    });
  }

  test("the family lists every workflow stage whose fix loop rewrites an artifact", () => {
    const dir = join(ROOT, "workflows-src", "stages");
    const artifactFixStages = readdirSync(dir)
      .filter((file) => /mode: 'artifact'/.test(readFileSync(join(dir, file), "utf8")))
      .map((file) => file.replace(/\.mjs$/, ""))
      .sort();

    assert.deepEqual(artifactFixStages, FAMILY.map(({ stage }) => stage).sort());
  });
});

describe("handedOnProblem", () => {
  const record = { key: "code-scenarios.fix.g1.r2.a1", sha256: "abc" };

  test("a ledger from before the record says nothing", () => {
    assert.equal(handedOnProblem(undefined, "code-scenarios.fix.g1.r2.a1", "abc"), null);
  });

  test("the scenarios the stage handed on say nothing", () => {
    assert.equal(handedOnProblem(record, "code-scenarios.fix.g1.r2.a1", "abc"), null);
  });

  test("another return than the one handed on is named, with both keys", () => {
    const problem = handedOnProblem(record, "code-scenarios.enumerate-scenarios-and-test-cases.-.r2.a1", "def");

    assert.match(problem, /code-scenarios\.enumerate-scenarios-and-test-cases\.-\.r2\.a1/);
    assert.match(problem, /code-scenarios\.fix\.g1\.r2\.a1/);
    assert.match(problem, /G:scenarios passed/);
  });

  test("the same return changed since it was handed on is named", () => {
    assert.match(handedOnProblem(record, "code-scenarios.fix.g1.r2.a1", "def"), /changed after G:scenarios passed/);
  });
});

describe("droppedCaseRowIds", () => {
  const row = (test_id, test_case_id) => ({ test_id, test_case_id });
  const scenariosOf = (...ids) => ({ scenarios: [{ scenario_id: "s", test_cases: ids.map((test_case_id) => ({ test_case_id })) }] });

  test("a built row whose case an earlier version listed and the standing one dropped is named", () => {
    const rows = [row("t1", "kept"), row("t2", "dropped")];

    assert.deepEqual(droppedCaseRowIds(rows, scenariosOf("kept"), [scenariosOf("kept", "dropped")]), ["t2"]);
  });

  test("a row whose case no version of the scenarios listed is left alone", () => {
    assert.deepEqual(droppedCaseRowIds([row("t1", "elsewhere")], scenariosOf("kept"), [scenariosOf("kept", "dropped")]), []);
  });

  test("a test id's newest row decides: one now built for a kept case is left alone", () => {
    const rows = [row("t2", "kept"), row("t2", "dropped")];

    assert.deepEqual(droppedCaseRowIds(rows, scenariosOf("kept"), [scenariosOf("kept", "dropped")]), []);
  });

  test("no standing scenarios to read cuts nothing", () => {
    assert.deepEqual(droppedCaseRowIds([row("t2", "dropped")], null, [scenariosOf("dropped")]), []);
  });
});
