// Scenario: fixes-keep-finish-valid. A review's fix rewrites a stage's return, and the return it writes stands in place of
// the one before. No fix is kept that the stage's finish would refuse: the fix loop judges every artifact fix with the
// check the finish uses (handoffs.mjs fixKeepProblem), and rolls a refused one back so the version before it stands, its
// words in the lessons. Live, T12a Mend 1 (2026-12-17): a scenarios fix dropped a bug fix's family, the finish
// stopped on "name no family", and the whole attempt was lost.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { execFileSync } from "./pb-in-process.mjs";
import { blockOf, runScript } from "./harness.mjs";
import { FIX_KEEP_CHECKS, fixKeepProblem } from "../../shared-node/handoffs.mjs";
import { buildKey, fixAttemptRound } from "../../shared-node/keys.mjs";
import { fixesToSetAside, standingKeysAmong } from "../../shared-node/standing-scenarios.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(join(REPO, path), "utf8"));
const STAGES_SRC = join(REPO, "workflows-src", "stages");

// ---- Fixture: one return per stage whose review fixes it in artifact mode, and the field its finish needs ----
const ONE_CASE = [{ scenario_id: "crash", description: "the crash", test_cases: [{ test_case_id: "no-crash", description: "an empty name does not crash" }, { test_case_id: "rename-no-crash", description: "rename with an empty name does not crash" }] }];
const KEPT = {
  intake: { agent: "classify-task", taskType: undefined, field: "task_type", valid: { ambiguity: "", task_type: "bug_fix", confidence: "high", rationale: "the task names a crash" } },
  "code-scenarios": { agent: "enumerate-scenarios-and-test-cases", taskType: "bug_fix", field: "family", valid: { ambiguity: "", notes: "", scenarios: ONE_CASE, family: [{ site: "the rename verb", why: "it trims the same name", test_case_ids: ["rename-no-crash"] }] } },
  "code-spike-document": { agent: "document-spike", taskType: undefined, field: "document", valid: { ambiguity: "", document: "# What the spike found\n", finding_map: [] } },
  "pr-draft": { agent: "draft-pull-request", taskType: undefined, field: "body", valid: { title: "Fix the crash", body: "Stops the crash on an empty name.\n", labels: [], base: "main", coordination: "", drafter_notes: "" } },
};
const without = (value, field) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== field));

// The stages whose workflow wires a fix loop, by the mode its fix config names.
const fixModes = () => Object.fromEntries(readdirSync(STAGES_SRC).filter((file) => file.endsWith(".mjs")).flatMap((file) => {
  const source = readFileSync(join(STAGES_SRC, file), "utf8");
  const mode = /mode: '(artifact|commit)'/.exec(source)?.[1];
  return mode === undefined ? [] : [[file.replace(/\.mjs$/, ""), { mode, source }]];
}));

test("every stage that fixes its return in artifact mode has a keep check, and no other stage has one", () => {
  const artifactStages = Object.entries(fixModes()).filter(([, { mode }]) => mode === "artifact").map(([stage]) => stage).sort();

  assert.deepEqual(Object.keys(FIX_KEEP_CHECKS).sort(), artifactStages, "one keep check per artifact-mode fix loop");
  assert.deepEqual(Object.keys(KEPT).sort(), artifactStages, "this test's table covers every one of them");
});

test("every stage with a fix loop either judges its fix with the keep check or commits it through pb's checkpoint", () => {
  for (const [stage, { mode, source }] of Object.entries(fixModes())) {
    if (mode === "artifact") assert.match(source, /^\/\/ pb-inline-module shared-node\/handoffs\.mjs$/m, `${stage} inlines the keep check its fix loop calls`);
    else assert.equal(mode, "commit", `${stage}: a commit-mode fix runs pb checkpoint, whose full suite the finish asks for, and a red one is rolled back`);
  }
});

for (const [stage, { taskType, field, valid }] of Object.entries(KEPT)) {
  test(`${stage}: a fix whose return drops ${field} is refused with words that name it, and the whole return passes`, () => {
    assert.equal(fixKeepProblem(stage, valid, taskType), null, "the whole return is kept");
    assert.match(fixKeepProblem(stage, without(valid, field), taskType) ?? "", new RegExp(field), `the refusal names ${field}`);
    assert.notEqual(fixKeepProblem(stage, null, taskType), null, "a fix that returned nothing is not kept either");
  });
}

test("code-scenarios: a fix may drop the family only with family_none_reason, and only a bug fix is asked", () => {
  const { valid } = KEPT["code-scenarios"];
  const noFamily = without(valid, "family");

  assert.equal(fixKeepProblem("code-scenarios", { ...noFamily, family: [], family_none_reason: "searched every verb that trims a name: only create does" }, "bug_fix"), null, "a stated reason for none stands in for the family");
  assert.equal(fixKeepProblem("code-scenarios", noFamily, "new_feature"), null, "a new feature has no family to keep");
  assert.match(fixKeepProblem("code-scenarios", { ...valid, scenarios: [] }, "new_feature") ?? "", /no test cases/, "a fix that drops every test case is refused for any task type");
});

test("a stage with no keep check keeps whatever its fix returns", () => {
  assert.equal(fixKeepProblem("code-safety-net", null, "bug_fix"), null);
});

// The finish's own pass over what stands: the fixes above the newest version that can finish, in the standing order the
// build reads (a kept fix over the producer's return of its attempt, whatever the rounds).
test("the finish sets aside only this attempt's fixes above the newest version that can finish", () => {
  const files = ["code-scenarios.enumerate-scenarios-and-test-cases.-.r2.a1.json", "code-scenarios.fix.g1.r2.a1.json", "code-scenarios.fix.g2.r3.a1.json"];
  const versions = standingKeysAmong(files, () => true);
  const [g2, g1, enumerated] = versions.map(({ pbKey }) => pbKey);
  const failing = (...keys) => (key) => (keys.includes(key) ? "the scenarios for a bug fix name no family" : null);

  assert.deepEqual([g2, g1, enumerated], ["code-scenarios.fix.g2.r3.a1", "code-scenarios.fix.g1.r2.a1", "code-scenarios.enumerate-scenarios-and-test-cases.-.r2.a1"], "fixes stand over the producer, the later round first");
  assert.deepEqual(fixesToSetAside(versions, 1, failing(g2)), [g2], "only the fix that broke it");
  assert.deepEqual(fixesToSetAside(versions, 1, failing(g2, g1)), [g2, g1], "down to the version that can finish");
  assert.deepEqual(fixesToSetAside(versions, 1, failing()), [], "nothing when what stands can finish");
  assert.deepEqual(fixesToSetAside(versions, 1, failing(g2, g1, enumerated)), [], "nothing when no version can finish: no fix is to blame");
  assert.deepEqual(fixesToSetAside(versions, 2, failing(g2)), [], "an earlier attempt's fix is not this attempt's to set aside");
});

// ---- The fix loop, through a wrapper stage built by the real bundler ----
const WRAPPER_STAGE = [
  "export const meta = { name: 'keep-fix-wrapper', description: 'test wrapper' };",
  "// pb-inline-module shared-node/step-recovery.mjs",
  "// pb-inline-module shared-node/limits.mjs",
  "// pb-inline-module shared-node/handoffs.mjs",
  "// pb-inline-module shared-node/keys.mjs",
  "// pb-inline-module shared-node/labels.mjs",
  "// pb-inline-module shared-node/lens-merge.mjs",
  "// pb-inline-module shared-node/shell-word.mjs",
  "// pb-inline-module shared-node/spent-line.mjs",
  "// pb-inline RUNNER_SCHEMA contracts/schemas/runner-result.schema.json",
  "",
  "pbArgs = args;",
  "return await fixLoop(args.config, args.survivors);",
  "",
].join("\n");
let root;
let wrapperPath;
before(() => {
  root = mkdtempSync(join(tmpdir(), "pb-keep-fix-"));
  mkdirSync(join(root, "workflows-src", "stages"), { recursive: true });
  symlinkSync(join(REPO, "shared-node"), join(root, "shared-node"));
  symlinkSync(join(REPO, "workflows-src", "shared"), join(root, "workflows-src", "shared"));
  symlinkSync(join(REPO, "contracts"), join(root, "contracts"));
  writeFileSync(join(root, "workflows-src", "stages", "keep-fix-wrapper.mjs"), WRAPPER_STAGE);
  execFileSync(process.execPath, [join(REPO, "scripts", "build-workflows.mjs"), "--root", root, "--src", join(root, "workflows-src"), "--out", join(root, "out")]);
  wrapperPath = join(root, "out", "keep-fix-wrapper.js");
});
after(() => rmSync(root, { recursive: true, force: true }));

const ATTEMPT = 1;
const BEFORE = (stage) => `.pairingbuddy/run/task/artifacts/${stage}.first.-.r1.a${ATTEMPT}.json`;
const configFor = (stage, { agent, taskType }) => ({
  stage,
  attempt: ATTEMPT,
  checkSchema: readJson("contracts/schemas/course-verdict.schema.json"),
  fix: {
    mode: "artifact",
    beforeKey: "before",
    agentType: `pairingbuddy:${agent}`,
    schemaByAgentType: { [`pairingbuddy:${agent}`]: readJson(`contracts/schemas/${agent}-result.schema.json`) },
    instruction: "Fix the findings below.",
    paths: { human_guidance: ".pairingbuddy/human-guidance.json" },
    before: BEFORE(stage),
    ...(taskType === undefined ? {} : { taskType }),
  },
});
const SURVIVORS = [{ id: "necessity-1", rule: "R1", severity: "high", kind: "fix-here", claim: "a case repeats another", where: "scenarios" }];
const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)[1];
const fixKey = (stage, fixAttempt) => buildKey({ stage, role: "fix", item: "g1", round: fixAttemptRound(fixAttempt), attempt: ATTEMPT });

// fixes: per fix call, the return without pb_key. The checker says better; every runner is a rollback pb accepted.
const agentFor = ({ fixes }) => {
  let n = 0;
  return async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:course-checker") return { pb_key: keyOf(prompt), finding_id: "necessity-1", verdict: "better", mistake: "none", what_went_wrong: "" };
    if (agentType === "pairingbuddy:runner") return { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, key: "k", note: "pb's note", failedAttempts: n, maxAttempts: 5, capped: false, stopped: false }) };
    const fix = fixes[Math.min(n, fixes.length - 1)];
    n += 1;
    return { pb_key: keyOf(prompt), ...fix };
  };
};
const runLoop = (stage, entry, fixes) => runScript(wrapperPath, { args: { config: configFor(stage, entry), survivors: SURVIVORS, pluginRoot: "/plugin", attempt: ATTEMPT, task: { description: "fix the crash" } }, agent: agentFor({ fixes }) });
const callsOf = (calls, agentType) => calls.filter(({ opts }) => opts.agentType === agentType);

for (const [stage, entry] of Object.entries(KEPT)) {
  test(`${stage}: a fix that drops ${entry.field} is rolled back unchecked, and the lessons say why`, async () => {
    const { calls, result } = await runLoop(stage, entry, [without(entry.valid, entry.field)]);

    const runners = callsOf(calls, "pairingbuddy:runner");
    assert.deepEqual(runners.map(({ prompt }) => blockOf(prompt, "commands")), [`node /plugin/cli/pb.mjs rollback --artifact --from ${fixKey(stage, 1)}`], "the refused fix is set aside, so the version before it stands");
    assert.equal(callsOf(calls, `pairingbuddy:${entry.agent}`).length, 1, "a review is fixed once");
    assert.ok(result.lessons.some((lesson) => new RegExp(entry.field).test(lesson)), `the lessons say the finish needs ${entry.field}: ${JSON.stringify(result.lessons)}`);
  });

  test(`${stage}: a fix that keeps ${entry.field} is checked and stands`, async () => {
    const { calls, result } = await runLoop(stage, entry, [entry.valid]);

    assert.equal(callsOf(calls, "pairingbuddy:course-checker").length, 1);
    assert.equal(result.before, `.pairingbuddy/run/task/artifacts/${fixKey(stage, 1)}.json`, "the fix that keeps it stands");
  });

  test(`${stage}: when every fix drops ${entry.field}, none is kept and the stage's first return stands`, async () => {
    const { calls, result } = await runLoop(stage, entry, [without(entry.valid, entry.field)]);

    assert.equal(callsOf(calls, "pairingbuddy:course-checker").length, 0, "no refused fix reaches a checker");
    assert.equal(result.before, BEFORE(stage), "the return before the fixes stands");
    assert.equal(result.final, undefined, "no fix's return is the stage's result");
    assert.equal(result.stopReason, null, "the finding is left as is and nothing stops");
  });
}
