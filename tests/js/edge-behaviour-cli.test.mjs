// The wiring of the edge-behaviour rule (edge-behaviour.mjs) against the real CLI: a fix that writes new behaviour with no
// failing test first is refused and kept as an edge gap, a return that names new_behaviour hands each to the build, and
// the build's finish hands the gaps (and the acceptance checks still failing) to its placeholders step as new test cases.
// Live, a document-template feature (2026-12-17): the safety net's fixers wrote the missing sections outside RED and GREEN.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { workRoute } from "../../shared-node/auto-route.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});
const makeDir = (prefix) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
};
const NO_HOME = makeDir("pb-no-home-");
const gitEnv = () => ({ ...process.env, ...ISOLATED_GIT, HOME: NO_HOME, XDG_CONFIG_HOME: NO_HOME });
const git = (dir, ...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv() }).stdout.trim();

const sections = (n) => Array.from({ length: n }, (_, i) => `  out.push("section ${i}");`).join("\n");

// A repo on branch `feature` with a seed commit and an active stage ledger. extraConfig goes into test-config.json.
function makeRepo({ stage, key, artifact, changes = {}, extraConfig = {}, task = "Render the template" }) {
  const dir = makeDir("pb-edge-");
  git(dir, "init", "-q", "-b", "feature");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "render.mjs"), "export function render(out) {\n  return out;\n}\n");
  writeFileSync(join(dir, "tests", "a.mjs"), "original test\n");
  writeFileSync(join(dir, "fake.mjs"), "// a passing runner\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  const configText = JSON.stringify({ source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake", ...extraConfig });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "new_feature",
    owner: { sessionId: null, lastSeen: null }, task, plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: stage, status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [], gates: {}, tests: { perTest: {} }, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null, checkpoints: [],
  });
  for (const [path, content] of Object.entries(changes)) writeFileSync(join(dir, path), content);
  if (key !== undefined) writeFileSync(join(taskDir, "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", commit_subject: "render the totals row", approach: "write the totals row", files_changed: Object.keys(changes), ...artifact }));
  return { dir, ledger: () => readLedger(ledgerPath), head: () => git(dir, "rev-parse", "HEAD") };
}

const pb = (repo, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", timeout: 30_000, env: gitEnv() });

// Only declared behaviour becomes a test case: a refused fix that names no new_behaviour leaves the build nothing (live: a
// refused fix's own words, "removed duplicate tests", came back as a gap the build wrote a test for).
test("a safety-net fix that writes new behaviour it does not declare is refused before any test runs, and its words are no test case", () => {
  const key = "code-safety-net.fix.g1.r2.a1";
  const repo = makeRepo({ stage: "code-safety-net", key, changes: { "render.mjs": `export function render(out) {\n${sections(20)}\n  return out;\n}\n` } });
  const seed = repo.head();

  const { status, stderr } = pb(repo, "checkpoint", "--step", "fix", "--from", key);

  assert.equal(status, 1);
  assert.match(stderr, /^pb: the fix adds new behaviour with no failing test first: 20 new lines of code in render\.mjs/m);
  assert.equal(repo.head(), seed, "nothing was committed");
  assert.deepEqual(repo.ledger().tests.edgeGaps ?? [], [], "nothing declared, nothing kept");
  assert.equal(repo.ledger().tests.checkpoint, undefined, "no test ran for it");
});

// Live (2026-12-26): a refused fix named eight behaviours in new_behaviour, and pb kept its approach instead ("tighten
// types and wording, move the plain statements to the query builder and close test gaps, leaving new behaviour to the
// build"), split into three gaps that named no behaviour. The placeholders step could write no test for them and stopped.
test("a refused fix whose return names new_behaviour keeps each named behaviour as a gap, not its approach", () => {
  const key = "code-safety-net.fix.g1.r2.a1";
  const repo = makeRepo({ stage: "code-safety-net", key, changes: { "render.mjs": `export function render(out) {\n${sections(20)}\n  return out;\n}\n` }, artifact: { approach: "tidy the wording, move the writes and close gaps, leaving new behaviour to the build", new_behaviour: ["the totals row", "the signature block"] } });

  const { status } = pb(repo, "checkpoint", "--step", "fix", "--from", key);

  assert.equal(status, 1);
  assert.deepEqual(repo.ledger().tests.edgeGaps.map(({ text }) => text), ["the totals row", "the signature block"]);
  assert.deepEqual(repo.ledger().tests.edgeGaps[0].from.files, ["render.mjs"], "the files its behaviour lives in, for a test the human names later");
});

// Live (a safety-net run): a fix refused as new behaviour was rolled back, and only what it named in new_behaviour went
// to the build; the review's other findings it was handed (a status loop that never ends, a missing test) were dropped.
// A finding is never dropped by the step that cannot do it: each goes where what it changes sends it (workRoute).
test("a refused fix hands every review finding it was given on by what the finding changes, beside what it named", () => {
  const key = "code-safety-net.fix.g1.r2.a1";
  const repo = makeRepo({ stage: "code-safety-net", key, changes: { "render.mjs": `export function render(out) {\n${sections(20)}\n  return out;\n}\n` }, artifact: { new_behaviour: ["the totals row"] } });
  const findings = [
    { rule: "a watch ends", severity: "medium", kind: "fix-here", title: "the orders status loop never ends its watch", claim: "It polls forever.", where: "render.mjs:2", changes: "behaviour" },
    { rule: "behaviour is tested", severity: "medium", kind: "fix-here", title: "no test covers an empty widget list", claim: "Nothing checks it.", where: "tests/a.mjs:1" },
    { rule: "one name per thing", severity: "low", kind: "drift", title: "the widget helper repeats the orders helper", claim: "Two copies.", where: "render.mjs:1", changes: "structure" },
  ];
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "artifacts", "code-safety-net.lens.code.r1.a1.json"), JSON.stringify({ pb_key: "code-safety-net.lens.code.r1.a1", ambiguity: null, not_checked: null, findings }));

  const { status } = pb(repo, "checkpoint", "--step", "fix", "--from", key);

  assert.equal(status, 1);
  const routed = repo.ledger().tests.edgeGaps.map((gap) => [gap.text, workRoute(gap)]);
  assert.deepEqual(routed, [
    ["the totals row", "build"],
    ["the orders status loop never ends its watch (render.mjs:2)", "build"],
    ["no test covers an empty widget list (tests/a.mjs:1)", "build"],
    ["the widget helper repeats the orders helper (render.mjs:1)", "refactor"],
  ]);
});

test("a fix whose return names new_behaviour commits the rest, and pb hands each behaviour to the build", () => {
  const key = "code-safety-net.fix.g1.r2.a1";
  const repo = makeRepo({ stage: "code-safety-net", key, changes: { "render.mjs": "export function render(out) {\n  return out ?? [];\n}\n" }, artifact: { new_behaviour: ["the totals row", "the signature block"] } });

  const { status, stdout, stderr } = pb(repo, "checkpoint", "--step", "fix", "--from", key);

  assert.equal(status, 0, stderr);
  assert.equal(JSON.parse(stdout).handedToBuild, 2);
  assert.deepEqual(repo.ledger().tests.edgeGaps.map(({ text }) => text), ["the totals row", "the signature block"]);
  assert.deepEqual(repo.ledger().tests.edgeGaps.map(({ from }) => from.files), [["render.mjs"], ["render.mjs"]]);
});

// Which kind an item a step leaves is, is the step's to declare: new_behaviour items go to the build, new_structure items
// (a rename, a comment, a duplicate test removed) to the refactor route. pb never sorts them by their words.
test("a fix whose return names new_structure keeps each item as a structure gap, which the build is never handed", () => {
  const key = "code-safety-net.fix.g1.r2.a1";
  const repo = makeRepo({ stage: "code-safety-net", key, changes: { "render.mjs": "export function render(out) {\n  return out ?? [];\n}\n" }, artifact: { new_behaviour: ["the totals row"], new_structure: ["the render test repeats the totals test"] } });

  const { status, stderr } = pb(repo, "checkpoint", "--step", "fix", "--from", key);

  assert.equal(status, 0, stderr);
  assert.deepEqual(repo.ledger().tests.edgeGaps.map(({ text, kind }) => [text, kind ?? null]), [["the totals row", null], ["the render test repeats the totals test", "structure"]]);
});

test("the build's finish hands the edge gaps and a failing acceptance check to its placeholders step as one coverage report", () => {
  const check = "node accept.mjs";
  const repo = makeRepo({ stage: "code-tdd", extraConfig: { acceptance_commands: [check] }, task: `Render the template\n\nDone when: \`${check}\` passes` });
  writeFileSync(join(repo.dir, "accept.mjs"), "console.log('the totals row is missing'); process.exit(1);\n");
  const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  const ledger = readLedger(ledgerPath);
  writeLedger(ledgerPath, { ...ledger, tests: { ...ledger.tests, edgeGaps: [{ id: "edge-1", text: "the signature block", from: { stage: "code-safety-net", attempt: 1, step: "fix" } }] } });

  const { status, stdout, stderr } = pb(repo, "stage", "finish");

  assert.equal(status, 0, stderr);
  const printed = JSON.parse(stdout);
  assert.equal(printed.finished, false);
  const report = JSON.parse(readFileSync(join(repo.dir, printed.gaps), "utf8"));
  assert.deepEqual(report.gaps.map(({ scenario_id: id }) => id), ["edge-1", "acceptance-1"]);
  assert.match(report.gaps[1].description, /node accept\.mjs/);
  assert.match(report.gaps[1].description, /the totals row is missing/);
  const after = repo.ledger().tests;
  assert.deepEqual(after.edgeGaps.map(({ id, handed }) => [id, handed?.stage]), [["edge-1", "code-tdd"], ["acceptance-1", "code-tdd"]], "each gap is handed once");
  assert.equal(after.acceptance.end[0].passed, false, "the end run is on record, for the safety net's done-conditions lens");
});

// Live, build unit T8c (Task 121): the build was sent back once for edge-1, the safety net's second attempt filed edge-2,
// and pb stopped the task instead of handing it over.
test("behaviour the safety net hands back on a later attempt goes to the build, though the build was sent back once already", () => {
  const repo = makeRepo({ stage: "code-safety-net" });
  const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  const ledger = readLedger(ledgerPath);
  const built = { id: "edge-1", text: "the totals row", from: { stage: "code-safety-net", attempt: 1, step: "fix" }, handed: { stage: "code-tdd", attempt: 2, times: 1 } };
  const late = { id: "edge-2", text: "the signature block", from: { stage: "code-safety-net", attempt: 2, step: "fix" } };
  writeLedger(ledgerPath, { ...ledger, sentBack: [{ from: "code-safety-net", to: "code-tdd", seq: 0 }], tests: { ...ledger.tests, edgeGaps: [built, late] } });

  const { status, stdout, stderr } = pb(repo, "stage", "back");

  assert.equal(status, 0, stderr);
  assert.equal(JSON.parse(stdout).to, "code-tdd");
  assert.equal(repo.ledger().stop, null, "no stop: the build writes its tests");
});

test("the safety net's send-back for behaviour past the build's last attempt is refused, so the stage goes on: no stop, the task's end leaves it to the human", () => {
  const repo = makeRepo({ stage: "code-safety-net" });
  const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  const ledger = readLedger(ledgerPath);
  const gap = { id: "edge-1", text: "the signature block", from: { stage: "code-safety-net", attempt: 1, step: "fix" }, refused: true };
  const back = (seq) => ({ from: "code-safety-net", to: "code-tdd", seq });
  writeLedger(ledgerPath, { ...ledger, sentBack: [back(0), back(1)], tests: { ...ledger.tests, edgeGaps: [gap] } });

  const { status, stdout, stderr } = pb(repo, "stage", "back");

  assert.equal(status, 1, stdout);
  assert.match(stderr, /send-backs for this task are spent[\s\S]*G:publish/);
  assert.equal(repo.ledger().stop, null, "pb never stops on its own limits");
});
