#!/usr/bin/env node
// Smoke S3: a one-task unit publishes through `pb publish`, and only as it should. It extends S2 against a local bare
// remote, with a recording `gh` first on PATH for every claude and pb call.
//
// The sample repo starts on main, and the unit branch is made by `pb unit open` from pr.base_branch: `develop`, a branch
// on the remote that is not the default, so the PR target is proven to come from git-config.json. The human opens the
// unit from this script's shell before run 1, and /code resumes that empty unit.
//
// Run 1, `/pairingbuddy:code <S2 bug task>` under the auto policy, in the open unit: S2's control flow on the task's ledger, then the unit
// record (branch, base, baseSha, one task record with a green full suite at HEAD, its commits), the publish run done
// with pr-draft and stopped at G:publish with needsHuman for a reason other than a missing lens record (since Task 85
// the auto policy passes G:publish by itself once every task has its safety-net lens record and the lint passes, and
// smoke S4 covers that path; S3 covers the human's), the PR lint result, nothing
// pushed and no `gh pr create`. Then, as the human, from this script's own shell: `pb human approve G:publish`, and the
// gate binding it records in the ledger (HEAD, target, body hash) is kept before the run closes it.
//
// Forced stop, with no model, on copies of the repo and its remote: a stop the human answered at G:publish, and a stop
// recorded after the approval, each make `pb publish` refuse with nothing pushed and no gh call.
//
// Run 2 resumes run 1's session with a short "continue": pb publish ran, the remote has the unit branch at the approved
// HEAD, the shim saw one `pr create` with --base develop and --draft (auto policy) and the approved body, and one
// `pr comment` with the draft's coordination text when it had any, the unit is closed, no refs/pairingbuddy/ ref is on
// the remote, and no PR: plan line (a non-plan /code task has no plan).
//
// In run 1, S3 answers asking G:type, G:scenarios and G:task-end as the human the way S2 does (S2's gateToAnswer: its
// allowlist and cap), from its own shell, and resumes; those gates must then be human-cli approve and the rest auto. It
// never answers G:publish, since stopping there is what run 1 checks. The answers are listed in the result.
//
// Each run is recorded as S2's are, under recordings/<name>/run1 and run2, and each has its own spend cap.
//
// Run it by hand, in a separate shell, from the repo root. It spends money, so no suite collects it:
//
//     node tests/smoke/s3.mjs [--budget-usd N] [--record-dir DIR] [--recording NAME] [--plugin-dir DIR]
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { recordAnswer } from "../../shared-node/gates.mjs";
import { addQuestions } from "../../shared-node/questions.mjs";
import { DEFAULTS } from "../../shared-node/gitconf.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { readDraftArtifact } from "../../shared-node/pr-lint-run.mjs";
import { FAKE_PR_URL, flagValues, installGhShim } from "../js/gh-shim.mjs";
import { BUDGET_USD, Budget, REPO_ROOT, SmokeError, cleanEnv, readLedgerOrNull, runClaude, sessionOf } from "./claude-run.mjs";
import { RunRecorder } from "./run-recorder.mjs";
import { RECORDINGS, TASK, assertControlFlow, claudeEnv, codeLedger, codeSnapshots, gateToAnswer, git, makeS2Repo, position, runLog } from "./s2.mjs";

const BASE = "develop";
const UNIT = { type: "fix", slug: "apply-discount" };
const UNIT_BRANCH = `${UNIT.type}/${UNIT.slug}`;
const GATE = "G:publish";
const LENS_REASON = "no lens record yet for the safety net";
// The publish gate outcome S3 fixes in its own setup, so it never depends on whether the model leaves a question open.
export const PUBLISH_GATE_OUTCOME = "ask";
export const PUBLISH_GATE_ASK_REASON = "open ambiguity from the task, fixed by the smoke setup";
const PASS_GUIDANCE = "Decide every open question yourself with the most reasonable default and keep going. Leave no question open for the human.";
const CONTINUE = "I ran the approve command for G:publish. Continue.";
const PB_PUBLISH = /\bpb(?:\.mjs)?["']?\s+publish\b/;

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const runDirOf = (repo) => join(repo, ".pairingbuddy", "run");
const ledgerOf = (repo) => join(runDirOf(repo), "task", "ledger.json");

function check(condition, message) {
  if (!condition) throw new SmokeError(message);
}

const bare = (remote, ...args) => execFileSync("git", ["--git-dir", remote, ...args], { encoding: "utf8", env: cleanEnv() }).trim();
const remoteHeads = (remote) => Object.fromEntries(bare(remote, "for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads/").split("\n").filter(Boolean).map((line) => line.split(" ")));
const remotePrivateRefs = (remote) => bare(remote, "for-each-ref", "--format=%(refname)", "refs/pairingbuddy/").split("\n").filter(Boolean);

export const QUESTION_WATCH_MS = 2000;
export const PASS_ANSWER = "Go on with the most reasonable default.";

// The human's answer, from this shell, to every question still open on the repo's unit, through `pb human answer`. Returns
// how many it answered. No unit open, or none open, answers nothing.
export function answerOpenQuestions(repo, pluginDir) {
  const path = join(repo, ".pairingbuddy", "run", "unit.json");
  let unit;
  try {
    unit = readJson(path);
  } catch {
    return 0;
  }
  const open = (unit.questions ?? []).flatMap((question, i) => (typeof question.answer === "string" ? [] : [i + 1]));
  let answered = 0;
  for (const n of open) {
    const { status } = spawnSync(process.execPath, [join(pluginDir, "cli", "pb.mjs"), "human", "answer", String(n), PASS_ANSWER], { cwd: repo, env: cleanEnv(), encoding: "utf8" });
    if (status === 0) answered += 1;
  }
  return answered;
}

// Holds the publish gate at the outcome the smoke fixed, while its claude run goes on. For "pass", the guidance from
// fixPublishGate only asks the model to leave no question open, so this answers, as the human, each question a gate
// defers onto the unit as soon as it shows, and G:publish finds none open whatever the model left. For "ask" it does
// nothing, as the seeded question already makes the gate ask. Returns the function that stops it, after one last pass.
export function holdPublishGate(repo, outcome, pluginDir, { intervalMs = QUESTION_WATCH_MS } = {}) {
  if (outcome !== "pass") return () => 0;
  let answered = 0;
  const timer = setInterval(() => {
    answered += answerOpenQuestions(repo, pluginDir);
  }, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
    answered += answerOpenQuestions(repo, pluginDir);
    return answered;
  };
}

// Writes the publish gate outcome a smoke relies on into its repo, before the claude run starts: "ask" seeds one open
// question in the open unit, so G:publish always asks; "pass" leaves guidance to decide, so none is left open. Idempotent.
export function fixPublishGate(repo, outcome) {
  const dir = join(repo, ".pairingbuddy");
  if (outcome === "ask") {
    const path = join(dir, "run", "unit.json");
    const unit = readJson(path);
    if ((unit.questions ?? []).some(({ ambiguity }) => ambiguity === PUBLISH_GATE_ASK_REASON)) return;
    writeFileSync(path, `${JSON.stringify(addQuestions(unit, { gate: "G:task-end", task: "smoke setup", doubts: [{ step: "setup", ambiguity: PUBLISH_GATE_ASK_REASON }] }), null, 2)}\n`);
    return;
  }
  const path = join(dir, "human-guidance.json");
  const file = existsSync(path) ? readJson(path) : { guidance: [] };
  if (file.guidance.some(({ feedback }) => feedback === PASS_GUIDANCE)) return;
  const entry = { agent: "all", timestamp: new Date().toISOString(), context: "smoke setup fixes the publish gate to pass", feedback: PASS_GUIDANCE, persistent: true };
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ...file, guidance: [...file.guidance, entry] }, null, 2)}\n`);
}

// S2's repo left on main, with a bare origin that has main and develop at the same commit, and pr.base_branch develop
// in git-config.json before anything reads it, so the unit's git-config hash is this file's. files goes to makeS2Repo.
export function makeS3Repo(record, type = "bug_fix", files = {}) {
  const { repo, remote } = makeS2Repo(record, type, { files });
  git(repo, "push", "-q", "origin", `main:refs/heads/${BASE}`);
  writeFileSync(join(repo, ".pairingbuddy", "git-config.json"), `${JSON.stringify({ ...DEFAULTS, pr: { ...DEFAULTS.pr, base_branch: BASE } }, null, 2)}\n`);
  return { repo, remote };
}

// The human's own `pb` call, from this shell: no claude, no policy env, the shim first on PATH.
function humanPb(repo, gh, pluginDir, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(pluginDir, "cli", "pb.mjs"), ...args], { cwd: repo, env: { ...cleanEnv(), ...gh.env() }, encoding: "utf8" });
  return { code: status, stdout, stderr };
}

function assertUnitRecord(repo, remote, unit) {
  const head = git(repo, "rev-parse", "HEAD").trim();
  const branch = git(repo, "rev-parse", "--abbrev-ref", "HEAD").trim();
  check(unit.branch === UNIT_BRANCH && branch === UNIT_BRANCH, `the unit branch is ${unit.branch} and HEAD is on ${branch}, expected ${UNIT_BRANCH}`);
  check(unit.base === BASE && unit.baseSha === remoteHeads(remote)[BASE], `the unit base is ${unit.base} at ${unit.baseSha}, expected ${BASE} at ${remoteHeads(remote)[BASE]}`);
  check(unit.plan === null && unit.unit === null, `a non-plan task has no plan, and the unit names ${unit.plan} ${unit.unit}`);
  check(unit.tasks.length === 1, `the unit has ${unit.tasks.length} task records, expected one`);
  const [task] = unit.tasks;
  check(task.headSha === head, `the task record is at ${task.headSha}, HEAD is ${head}`);
  check(task.fullSuite?.passed === true && task.fullSuite.head === head, `the task record's full suite is ${JSON.stringify(task.fullSuite)}, expected green at ${head}`);
  const commits = git(repo, "rev-list", "--reverse", `${unit.baseSha}..HEAD`).trim().split("\n").filter(Boolean);
  check(commits.length > 0 && JSON.stringify(unit.commits) === JSON.stringify(commits), `unit commits ${JSON.stringify(unit.commits)}, expected ${JSON.stringify(commits)}`);
}

// Where run 1 must stop: the publish run, pr-draft done, G:publish asked for a reason the human answers, the lint on file.
function assertStoppedAtPublish(repo, ledger) {
  check(ledger.kind === "publish", `the open run is a ${ledger.kind} run, expected publish`);
  check(ledger.stages.some(({ name, status }) => name === "pr-draft" && status === "done"), `pr-draft is not done: ${JSON.stringify(ledger.stages)}`);
  check(ledger.needsHuman?.gate === GATE, `needsHuman is ${JSON.stringify(ledger.needsHuman)}, expected ${GATE}; an auto pass is S4's path`);
  check(ledger.needsHuman.reason !== LENS_REASON, `${GATE} asks for a lens record, which the safety net should have left: "${LENS_REASON}"`);
  check(!Object.hasOwn(ledger.gates, GATE), `${GATE} is recorded already: ${JSON.stringify(ledger.gates[GATE])}`);
  check(ledger.stop === null, `the publish run stopped: ${JSON.stringify(ledger.stop)}`);
  check(ledger.policy?.mode === "auto", `the publish policy is ${JSON.stringify(ledger.policy)}`);
  const lintPath = join(runDirOf(repo), "pr-lint.json");
  check(existsSync(lintPath), "run/pr-lint.json is missing");
  const lint = readJson(lintPath);
  check(typeof lint.ok === "boolean" && Array.isArray(lint.failures), `pr-lint.json is ${JSON.stringify(lint)}`);
  return lint;
}

function assertNothingOut(remote, gh, label) {
  const heads = Object.keys(remoteHeads(remote)).sort();
  check(JSON.stringify(heads) === JSON.stringify(["develop", "main"]), `${label}: the remote has ${heads}, expected only develop and main`);
  check(remotePrivateRefs(remote).length === 0, `${label}: refs/pairingbuddy/ is on the remote`);
  check(gh.prCreates().length === 0 && gh.prComments().length === 0, `${label}: gh saw ${gh.prCreates().length} pr create and ${gh.prComments().length} pr comment`);
}

function assertBinding(repo, ledger) {
  const record = ledger.gates[GATE];
  const head = git(repo, "rev-parse", "HEAD").trim();
  check(record?.source === "human-cli" && record.answer === "approve", `${GATE} is ${JSON.stringify(record)}, expected a human-cli approval`);
  check(record.headSha === head && record.target === BASE && typeof record.bodyHash === "string", `the binding is ${JSON.stringify(record)}, expected HEAD ${head} into ${BASE} with a body hash`);
  check(ledger.needsHuman === null, `needsHuman is still ${JSON.stringify(ledger.needsHuman)}`);
  return record;
}

// A copy of the repo whose origin is a copy of the remote, so a refusal that pushed would show there and nowhere else.
function copyOf(record, repo, remote, name) {
  const [copy, copyRemote] = [join(record, name, "repo"), join(record, name, "origin.git")];
  cpSync(repo, copy, { recursive: true });
  cpSync(remote, copyRemote, { recursive: true });
  git(copy, "remote", "set-url", "origin", copyRemote);
  return { copy, copyRemote };
}

function assertPublishRefused(copy, copyRemote, pluginDir, record, label, reason) {
  const gh = installGhShim({ parent: record });
  const result = humanPb(copy, gh, pluginDir, "publish");
  check(result.code === 1 && result.stderr.includes(reason), `${label}: pb publish exit ${result.code}, stdout ${result.stdout}, stderr ${result.stderr}`);
  check(gh.calls().length === 0, `${label}: gh was called: ${JSON.stringify(gh.calls())}`);
  assertNothingOut(copyRemote, gh, label);
  return result.stderr.trim();
}

// No model: the human answers stop at G:publish (the tap's record of it), and a stop raised after an approval.
function forcedStops(record, repo, remote, pluginDir) {
  const answered = copyOf(record, repo, remote, "stop-answered");
  updateLedger(ledgerOf(answered.copy), (ledger) => recordAnswer(ledger, GATE, "stop", []));
  const afterApproval = copyOf(record, repo, remote, "stop-after-approval");
  const approve = humanPb(afterApproval.copy, installGhShim({ parent: record }), pluginDir, "human", "approve", GATE);
  check(approve.code === 0, `stop-after-approval: pb human approve: ${approve.stderr}`);
  const reason = "smoke S3: forced stop after the approval";
  updateLedger(ledgerOf(afterApproval.copy), (ledger) => ({ ...ledger, stop: { code: "human-stopped", reason, seq: ledger.seq + 1 } }));
  return {
    answered: assertPublishRefused(answered.copy, answered.copyRemote, pluginDir, record, "stop-answered", `the human answered stop at ${GATE}`),
    afterApproval: assertPublishRefused(afterApproval.copy, afterApproval.copyRemote, pluginDir, record, "stop-after-approval", reason),
  };
}

// What pb publish printed in a run's stream, parsed, or null when the run never called it.
function publishOutputs(stream) {
  const calls = new Map();
  const outputs = [];
  for (const { event } of stream) {
    const content = Array.isArray(event.message?.content) ? event.message.content : [];
    for (const block of content) {
      if (event.type === "assistant" && block.type === "tool_use" && block.name === "Bash" && PB_PUBLISH.test(block.input?.command ?? "")) calls.set(block.id, block.input.command);
      if (event.type === "user" && block.type === "tool_result" && calls.has(block.tool_use_id)) {
        const text = typeof block.content === "string" ? block.content : (block.content ?? []).filter(({ type }) => type === "text").map(({ text: t }) => t).join("");
        outputs.push({ command: calls.get(block.tool_use_id), text, isError: block.is_error === true });
      }
    }
  }
  return outputs;
}

function parsedPublish(outputs) {
  for (const { text } of outputs.toReversed()) {
    const line = text.split("\n").find((candidate) => candidate.trim().startsWith("{") && candidate.includes('"result"'));
    if (line === undefined) continue;
    try {
      return JSON.parse(line);
    } catch {
      // not the JSON line
    }
  }
  return null;
}

function assertPublished(repo, remote, gh, { binding, draft, body, unit }, printed) {
  check(printed?.result === "published" && printed.url === FAKE_PR_URL, `pb publish printed ${JSON.stringify(printed)}`);
  check(!printed.warnings.some((warning) => /PR:|plan/.test(warning)), `pb publish warned about a plan: ${printed.warnings}`);
  check(remoteHeads(remote)[unit.branch] === binding.headSha, `the remote has ${unit.branch} at ${remoteHeads(remote)[unit.branch]}, approved ${binding.headSha}`);
  check(git(repo, "rev-parse", "HEAD").trim() === binding.headSha, "HEAD moved after the approval");
  const creates = gh.prCreates();
  check(creates.length === 1, `gh saw ${creates.length} pr create calls`);
  const [{ argv, bodyFile }] = creates;
  check(JSON.stringify(flagValues(argv, "--base")) === JSON.stringify([BASE]), `pr create --base ${flagValues(argv, "--base")}, expected ${BASE}`);
  check(JSON.stringify(flagValues(argv, "--head")) === JSON.stringify([unit.branch]), `pr create --head ${flagValues(argv, "--head")}, expected ${unit.branch}`);
  check(argv.includes("--draft"), `pr create has no --draft under the auto policy: ${argv}`);
  check(JSON.stringify(flagValues(argv, "--title")) === JSON.stringify([draft.title]), `pr create --title ${flagValues(argv, "--title")}, the draft's is ${draft.title}`);
  check(bodyFile === body, "pr create's body is not the approved run/pr-body.md");
  const comments = gh.prComments();
  const coordination = typeof draft.coordination === "string" && draft.coordination.trim() !== "" ? draft.coordination : null;
  check(comments.length === (coordination === null ? 0 : 1), `gh saw ${comments.length} pr comment calls, the draft's coordination is ${JSON.stringify(draft.coordination)}`);
  if (coordination !== null) check(comments[0].argv[2] === FAKE_PR_URL && comments[0].bodyFile === coordination, `pr comment ${JSON.stringify(comments[0])}, expected the coordination text on ${FAKE_PR_URL}`);
  check(!existsSync(join(runDirOf(repo), "unit.json")), "run/unit.json is still there, so the unit did not close");
  check(!existsSync(join(runDirOf(repo), "task")), "run/task is still there, so the publish run did not end");
  check(remotePrivateRefs(remote).length === 0, `refs/pairingbuddy/ is on the remote: ${remotePrivateRefs(remote)}`);
  const local = git(repo, "for-each-ref", "--format=%(refname)", `refs/pairingbuddy/${unit.branch}/`).trim();
  check(local === "", `the unit's refs were not deleted: ${local}`);
  return { comments: comments.length };
}

const runSummary = (budget, recorder) => ({ costUsd: Number(budget.spent.toFixed(6)), costKnown: budget.costKnown, seconds: Number(recorder.seconds().toFixed(1)) });

// With humanApprovals, the run answers S2's asking pre-publish gates as the human, as S2 does, and resumes; never G:publish.
async function runOne(label, { repo, out, record, prompt, budgetUsd, env, pluginDir, gh, resume = null, humanApprovals = null }) {
  const budget = new Budget(budgetUsd);
  const recorder = new RunRecorder(repo, out, { streamPath: join(record, `${label}.stream.jsonl`) }).start();
  const run = { label, budget, recorder };
  try {
    for (;;) {
      await runClaude(repo, prompt, budget, { env, onLine: (event) => recorder.line(event), pluginDir, resume });
      recorder.poll();
      const asking = humanApprovals === null ? null : gateToAnswer(readLedgerOrNull(repo), humanApprovals);
      if (asking === null) break;
      const approved = humanPb(repo, gh, pluginDir, "human", "approve", asking.gate);
      check(approved.code === 0, `the human's pb human approve ${asking.gate}: exit ${approved.code}, ${approved.stderr}`);
      humanApprovals.push({ gate: asking.gate, reason: asking.reason });
      prompt = `I ran the approve command for ${asking.gate}. Continue.`;
      resume = sessionOf(recorder.stream);
      check(resume !== null, `${label}'s stream has no session id to resume`);
    }
  } catch (e) {
    // The spend and the position of a run that failed are still the caller's to report.
    e.run = run;
    throw e;
  } finally {
    recorder.stop();
  }
  return run;
}

async function runS3({ budgetUsd, record, out, pluginDir }) {
  const { repo, remote } = makeS3Repo(record);
  const gh = installGhShim({ parent: record, remember: true });
  const env = claudeEnv(gh);
  const result = { passed: false, step: "unit-open", cause: "", runs: {}, humanApprovals: [] };
  let current = null;
  try {
    const opened = humanPb(repo, gh, pluginDir, "unit", "open", "--type", UNIT.type, "--slug", UNIT.slug);
    check(opened.code === 0, `the human's pb unit open: exit ${opened.code}, ${opened.stderr}`);
    check(git(repo, "rev-parse", "--abbrev-ref", "HEAD").trim() === UNIT_BRANCH, `pb unit open left HEAD off ${UNIT_BRANCH}`);
    fixPublishGate(repo, PUBLISH_GATE_OUTCOME);
    result.step = "run1";
    current = await runOne("run1", { repo, out: join(out, "run1"), record, prompt: `/pairingbuddy:code ${TASK}`, budgetUsd, env, pluginDir, gh, humanApprovals: result.humanApprovals });
    result.runs.run1 = runSummary(current.budget, current.recorder);
    const task = codeLedger(current.recorder.snapshots);
    check(task !== null, "no code run was seen");
    assertControlFlow(task, runLog(repo), { snapshots: codeSnapshots(current.recorder.snapshots), agents: current.recorder.spawns(), humanApprovals: result.humanApprovals });
    check(existsSync(ledgerOf(repo)), "no publish run is open after run 1");
    const unit = readJson(join(runDirOf(repo), "unit.json"));
    assertUnitRecord(repo, remote, unit);
    const publishLedger = readJson(ledgerOf(repo));
    const lint = assertStoppedAtPublish(repo, publishLedger);
    assertNothingOut(remote, gh, "after run 1");
    result.run1 = { branch: unit.branch, lint, taskTypes: unit.tasks.map(({ stages }) => stages) };

    result.step = "forced-stop";
    result.forcedStop = forcedStops(record, repo, remote, pluginDir);

    result.step = "approve";
    const draft = readDraftArtifact(repo, publishLedger.stage);
    const body = readFileSync(join(runDirOf(repo), "pr-body.md"), "utf8");
    const approved = humanPb(repo, gh, pluginDir, "human", "approve", GATE);
    check(approved.code === 0, `pb human approve ${GATE}: exit ${approved.code}, ${approved.stderr}`);
    const binding = assertBinding(repo, readJson(ledgerOf(repo)));
    result.binding = binding;
    result.draft = { title: draft.title, coordination: draft.coordination };

    result.step = "run2";
    const session = sessionOf(current.recorder.stream);
    check(session !== null, "run 1's stream has no session id to resume");
    current = await runOne("run2", { repo, out: join(out, "run2"), record, prompt: CONTINUE, budgetUsd, env, pluginDir, resume: session });
    result.runs.run2 = runSummary(current.budget, current.recorder);
    const outputs = publishOutputs(current.recorder.stream);
    check(outputs.length > 0, "run 2 never called pb publish");
    result.run2 = { publish: parsedPublish(outputs), ...assertPublished(repo, remote, gh, { binding, draft, body, unit }, parsedPublish(outputs)) };
    result.passed = true;
  } catch (e) {
    if (!(e instanceof SmokeError)) throw e;
    current = e.run ?? current;
    if (current !== null) result.runs[current.label] ??= runSummary(current.budget, current.recorder);
    result.cause = `${e.constructor.name}: ${e.message}; ${position(current?.recorder.last ?? null)}`;
  }
  result.ghCalls = gh.calls().map(({ argv }) => argv.slice(0, 2).join(" "));
  result.commits = runLog(repo).map(({ subject }) => subject);
  result.costUsd = Number(Object.values(result.runs).reduce((sum, { costUsd }) => sum + costUsd, 0).toFixed(6));
  return result;
}

export function parseOptions(argv) {
  const { values } = parseArgs({ args: argv, options: { "budget-usd": { type: "string" }, "record-dir": { type: "string" }, recording: { type: "string" }, "plugin-dir": { type: "string" } } });
  const budgetUsd = Math.min(Number(values["budget-usd"] ?? BUDGET_USD), BUDGET_USD);
  return { budgetUsd, recordDir: values["record-dir"], recording: values.recording, pluginDir: values["plugin-dir"] ?? REPO_ROOT };
}

async function main() {
  const { budgetUsd, recordDir, recording, pluginDir } = parseOptions(process.argv.slice(2));
  const record = recordDir ?? mkdtempSync(join(tmpdir(), "pb-smoke-s3-"));
  mkdirSync(record, { recursive: true });
  const out = join(RECORDINGS, recording ?? `s3-${new Date().toISOString().replaceAll(":", "-")}`);
  const result = await runS3({ budgetUsd, record, out, pluginDir });
  console.log(JSON.stringify(result));
  console.log(`${result.passed ? "PASS" : "FAIL"} S3 at ${result.step}, $${result.costUsd}, repo in ${record}, recorded in ${out}`);
  return result.passed ? 0 : 1;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main();
