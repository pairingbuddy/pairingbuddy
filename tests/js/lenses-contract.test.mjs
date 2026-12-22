// Scenario: lens-map-contract. contracts/lenses.json replaces tests/fixtures/lens-map.json; every lens entry names a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lensMapProblems } from "../../shared-node/lenses-contract.mjs";
import { wiredLensConfig } from "../../shared-node/lens-merge.mjs";
import { KEY_TOKEN } from "../../shared-node/keys.mjs";
const REAL_LENS_MAP = JSON.parse(readFileSync(new URL("../../contracts/lenses.json", import.meta.url), "utf8"));
const prDraftBrief = (name) => wiredLensConfig(REAL_LENS_MAP, "pr-draft").lenses.find((lens) => lens.name === name).brief;
const withLightReview = (patch) => ({ ...REAL_LENS_MAP, lightReview: { ...REAL_LENS_MAP.lightReview, ...patch } });

test("contracts/lenses.json parses and every row has a stage id and a lenses list whose entries each have a non-empty name, in the D8 lens-map shape the label-contract test already reads", () => {
  const { rows } = REAL_LENS_MAP;

  assert.ok(Array.isArray(rows) && rows.length > 0, "lenses.json has a non-empty rows list");
  for (const row of rows) {
    assert.ok(row.stage, `${row.row} has a stage id`);
    assert.ok(Array.isArray(row.lenses), `${row.row} has a lenses list`);
    for (const lens of row.lenses) assert.ok(typeof lens.name === "string" && lens.name !== "", `${row.row} lens has a non-empty name`);
  }
});

test("A lens entry with no model (or an empty model) is reported by the contract check; a valid map reports nothing", () => {
  const valid = { rows: [{ row: "scenarios", stage: "scenarios", lenses: [{ name: "necessity", model: "sonnet" }] }] };
  const noModel = { rows: [{ row: "scenarios", stage: "scenarios", lenses: [{ name: "necessity" }] }] };
  const emptyModel = { rows: [{ row: "scenarios", stage: "scenarios", lenses: [{ name: "necessity", model: "" }] }] };

  assert.deepEqual(lensMapProblems(valid), [], "a valid map reports nothing");
  assert.match(lensMapProblems(noModel).join("\n"), /scenarios: lens necessity has no model/, "a lens with no model is reported");
  assert.match(lensMapProblems(emptyModel).join("\n"), /scenarios: lens necessity has no model/, "a lens with an empty model is reported");
});

test("Every model is a bare alias (sonnet or opus), never a full model id, so the smoke env mapping can rewrite it", () => {
  const fullId = { rows: [{ row: "scenarios", stage: "scenarios", lenses: [{ name: "necessity", model: "claude-sonnet-4-5" }] }] };

  assert.match(lensMapProblems(fullId).join("\n"), /scenarios: lens necessity model claude-sonnet-4-5 is not a bare alias/, "a full model id is reported");
  assert.deepEqual(lensMapProblems(REAL_LENS_MAP), [], "the real lens map has no problems");
});

test("lenses-json-rows-with-refute-name-caps", () => {
  const isPositiveInt = (n) => Number.isInteger(n) && n > 0;
  const refuteRows = REAL_LENS_MAP.rows.filter((row) => row.refute !== "none");
  const noCaps = { rows: [{ row: "scenarios", stage: "scenarios", lenses: [{ name: "necessity", model: "sonnet" }], refute: "one" }] };

  const problems = lensMapProblems(REAL_LENS_MAP);

  assert.ok(refuteRows.length > 0, "the real lens map has rows that refute");
  assert.deepEqual(problems, [], "the real lens map reports no cap problems");
  assert.match(lensMapProblems(noCaps).join("\n"), /scenarios: .*maxRefuters/, "a refuting row without maxRefuters is reported");
  assert.match(lensMapProblems(noCaps).join("\n"), /scenarios: .*maxFindingsPerLens/, "a refuting row without maxFindingsPerLens is reported");
  for (const row of refuteRows) {
    assert.ok(isPositiveInt(row.maxRefuters), `${row.row} names maxRefuters as a positive integer`);
    assert.ok(isPositiveInt(row.maxFindingsPerLens), `${row.row} names maxFindingsPerLens as a positive integer`);
  }
});

test("A cap of 0 is reported, on a refuting row or a row that only names a cap", () => {
  const zeroCap = (row) => ({ rows: [{ row: "scenarios", stage: "scenarios", lenses: [{ name: "necessity", model: "sonnet" }], ...row }] });

  const refuting = lensMapProblems(zeroCap({ refute: "one", maxRefuters: 3, maxFindingsPerLens: 0 })).join("\n");
  const named = lensMapProblems(zeroCap({ refute: "none", maxFindingsPerLens: 0 })).join("\n");

  assert.match(refuting, /scenarios: maxFindingsPerLens must be a positive integer/);
  assert.match(named, /scenarios: maxFindingsPerLens must be a positive integer/);
  assert.deepEqual(lensMapProblems(zeroCap({ refute: "none" })), [], "a non-refuting row needs no caps");
});

// Scenario: misalignment-empty-corpus. A lens that needs a corpus declares "needsCorpus" as a boolean on its entry.
test("misalignment_needs_corpus_boolean", () => {
  const lensMap = (needsCorpus) => ({ rows: [{ row: "scenarios", stage: "scenarios", lenses: [{ name: "corpus-misalignment", model: "sonnet", needsCorpus }] }] });

  assert.deepEqual(lensMapProblems(lensMap(true)), [], "a boolean true needsCorpus is accepted");
  assert.deepEqual(lensMapProblems(lensMap(false)), [], "a boolean false needsCorpus is accepted");
  assert.match(lensMapProblems(lensMap("yes")).join("\n"), /scenarios: lens corpus-misalignment needsCorpus must be a boolean/, "a non-boolean needsCorpus is reported");
});

test("A lens name that fails the key rule is reported, and every real lens name passes it", () => {
  const named = (name) => ({ rows: [{ row: "scenarios", stage: "scenarios", lenses: [{ name, model: "sonnet" }] }] });

  assert.match(lensMapProblems(named("pyramid level")).join("\n"), /scenarios: lens pyramid level name does not fit the key rule/, "a name with a space is reported");
  assert.match(lensMapProblems(named("PR-unit-fit")).join("\n"), /scenarios: lens PR-unit-fit name does not fit the key rule/, "a name with a capital is reported");
  assert.deepEqual(lensMapProblems(named("pyramid-level")), [], "a kebab-case name passes");
  for (const { lenses } of REAL_LENS_MAP.rows) for (const { name } of lenses) assert.ok(KEY_TOKEN.test(name), `${name} fits the key rule`);
});

// Scenario: light-review-contract. The lightReview block of contracts/lenses.json and its validation.
test("real-block-has-six-focuses-and-passes", () => {
  const { lightReview } = REAL_LENS_MAP;

  assert.ok(lightReview, "the real lens map has a lightReview block");
  assert.equal(lightReview.model, "sonnet", "lightReview runs on sonnet");
  assert.equal(lightReview.maxFocuses, 2, "lightReview picks at most two focuses");
  assert.deepEqual(lightReview.rule, { test: "test-quality", production: "code-smell" }, "the focus rule maps test and production changes");
  assert.deepEqual(
    lightReview.catalog.map(({ name }) => name),
    ["code-smell", "naming-and-domain", "duplication-against-corpus", "test-quality", "test-level", "design-fit"],
    "the catalog holds the six focuses in order",
  );
  for (const { name, brief } of lightReview.catalog) assert.ok(typeof brief === "string" && brief.length > 0, `${name} has a non-empty brief`);
  assert.deepEqual(lensMapProblems(REAL_LENS_MAP), [], "the real lens map has no problems");
});
test("rule-focus-outside-catalog-reported", () => {
  const lensMap = withLightReview({ rule: { ...REAL_LENS_MAP.lightReview.rule, test: "security" } });

  const problems = lensMapProblems(lensMap);

  assert.ok(
    problems.some((problem) => /lightReview: .*security.*catalog/.test(problem)),
    `a rule focus outside the catalog is reported, got: ${JSON.stringify(problems)}`,
  );
});
test("catalog-name-breaking-key-rule-reported", () => {
  const lensMap = withLightReview({ catalog: [...REAL_LENS_MAP.lightReview.catalog, { name: "Code Smell", brief: "x" }] });

  const problems = lensMapProblems(lensMap);

  assert.match(problems.join("\n"), /lightReview: .*Code Smell.*key rule/, `a catalog name that fails the key rule is reported, got: ${JSON.stringify(problems)}`);
});

// Scenario: attempt-cap-contract. The lenses contract carries the hard cap of fix attempts per stage (node tests, shared-node)
// Test case: lenses-max-attempts-is-5
test("contracts/lenses.json caps fix attempts at the one stall rule's STALL_AFTER", async () => {
  const { STALL_AFTER } = await import("../../shared-node/limits.mjs");
  assert.equal(REAL_LENS_MAP.maxAttempts, STALL_AFTER);
});
// Test case: lens-map-refuses-bad-max-attempts
test("lensMapProblems reports a problem when maxAttempts is not a positive integer (e.g. 0 or 2.5)", () => {
  const withCap = (maxAttempts) => ({ ...REAL_LENS_MAP, maxAttempts });

  assert.match(lensMapProblems(withCap(0)).join("\n"), /maxAttempts/, "a zero cap is reported");
  assert.match(lensMapProblems(withCap(2.5)).join("\n"), /maxAttempts/, "a fractional cap is reported");
  assert.deepEqual(lensMapProblems(withCap(5)), [], "a positive integer cap passes");
});

// Scenario: lens-map-wires-pr-draft
test("wiredLensConfig wires both pr-draft lenses, claims then permanence, with no refuter", () => {
  const config = wiredLensConfig(REAL_LENS_MAP, "pr-draft");

  assert.deepEqual(config.lenses.map(({ name, model }) => ({ name, model })), [{ name: "claims", model: "sonnet" }, { name: "permanence", model: "sonnet" }], "pr-draft wires claims then permanence, both on sonnet");
  assert.equal(config.refute, "none", "pr-draft runs no refuter");
});
test("the pr-draft lenses carry briefs: claims against the diff and the unit record, permanence as git log in a year", () => {
  assert.match(prDraftBrief("claims"), /diff/, "claims checks the diff");
  assert.match(prDraftBrief("claims"), /unit record/, "claims checks the recorded runs in the unit record");
  assert.match(prDraftBrief("permanence"), /git log/, "permanence reads the draft as git log");
  assert.match(prDraftBrief("permanence"), /year/, "a year from now");
});
test("lensMapProblems reports a problem naming the row, the lens and ignoreFields when it is not a list of non-empty strings", () => {
  const withIgnore = (ignoreFields) => ({ ...REAL_LENS_MAP, rows: REAL_LENS_MAP.rows.map((row) => (row.row === "pr-draft" ? { ...row, lenses: row.lenses.map((lens) => (lens.name === "permanence" ? { ...lens, ignoreFields } : lens)) } : row)) });

  assert.match(lensMapProblems(withIgnore("base")).join("\n"), /pr-draft.*permanence.*ignoreFields/, "a string is reported");
  assert.match(lensMapProblems(withIgnore([""])).join("\n"), /pr-draft.*permanence.*ignoreFields/, "an empty field is reported");
  assert.deepEqual(lensMapProblems(withIgnore(["base"])), [], "a list of fields passes");
});
test("lensMapProblems reports a problem naming the row and wiresAll when a row's wiresAll is not a boolean", () => {
  const withWiresAll = (wiresAll) => ({ ...REAL_LENS_MAP, rows: REAL_LENS_MAP.rows.map((row) => (row.row === "pr-draft" ? { ...row, wiresAll } : row)) });

  assert.match(lensMapProblems(withWiresAll("yes")).join("\n"), /pr-draft.*wiresAll/, "a string wiresAll is reported");
  assert.match(lensMapProblems(withWiresAll(1)).join("\n"), /pr-draft.*wiresAll/, "a numeric wiresAll is reported");
  assert.deepEqual(lensMapProblems(withWiresAll(true)), [], "a boolean wiresAll passes");
});
test("lensMapProblems reports a problem naming the row, the lens and brief when a lens brief is empty or not a string", () => {
  const withClaimsBrief = (brief) => ({ ...REAL_LENS_MAP, rows: REAL_LENS_MAP.rows.map((row) => (row.row === "pr-draft" ? { ...row, lenses: row.lenses.map((lens) => (lens.name === "claims" ? { ...lens, brief } : lens)) } : row)) });
  // A real lens map comes from JSON, where a missing brief means no key at all.
  const withoutClaimsBrief = { ...REAL_LENS_MAP, rows: REAL_LENS_MAP.rows.map((row) => (row.row === "pr-draft" ? { ...row, lenses: row.lenses.map((lens) => (lens.name === "claims" ? (({ brief, ...rest }) => rest)(lens) : lens)) } : row)) };

  assert.match(lensMapProblems(withClaimsBrief("")).join("\n"), /pr-draft.*claims.*brief/, "an empty brief is reported");
  assert.match(lensMapProblems(withClaimsBrief(3)).join("\n"), /pr-draft.*claims.*brief/, "a non-string brief is reported");
  assert.deepEqual(lensMapProblems(withClaimsBrief("Check every claim against the diff.")), [], "a non-empty string brief passes");
  assert.deepEqual(lensMapProblems(withoutClaimsBrief), [], "a lens with no brief passes");
});

// Scenario: permanence-brief-contract. The permanence lens brief in contracts/lenses.json asks the brevity question.
test("permanence-brief-asks-year-reader-needs-each-sentence", () => {
  const brief = prDraftBrief("permanence");

  assert.match(brief, /each sentence/i, "the brief goes sentence by sentence");
  assert.match(brief, /each sentence.*would need/i, "the brief asks whether a reader a year from now would need it");
});

test("the scenarios lens that runs flags a test that only a live, paid or manual run could pass, as a final check", () => {
  const [{ brief }] = wiredLensConfig(REAL_LENS_MAP, "code-scenarios").lenses;

  assert.match(brief ?? "", /live/);
  assert.match(brief ?? "", /final_checks/);
});

// Scenario: fix-twice. The safety net for a bug fix checks the family claim: a sibling the fix and its tests miss is a finding.
test("the bug fix safety net has a family lens that checks the family claim, and a new feature's has none", () => {
  const lensNames = (taskType) => wiredLensConfig(REAL_LENS_MAP, "code-safety-net", taskType).lenses.map(({ name }) => name);
  const family = wiredLensConfig(REAL_LENS_MAP, "code-safety-net", "bug_fix").lenses.find(({ name }) => name === "family");

  assert.ok(lensNames("bug_fix").includes("family"), "a bug fix is checked for its family");
  assert.ok(!lensNames("new_feature").includes("family"), "a new feature has no family to check");
  assert.match(family?.brief ?? "", /family_none_reason/, "the lens weighs a stated reason for no family too");
  for (const name of ["code", "existing-behaviour", "tests", "corpus-misalignment"]) assert.ok(lensNames("bug_fix").includes(name), `the bug fix safety net keeps ${name}`);
});
