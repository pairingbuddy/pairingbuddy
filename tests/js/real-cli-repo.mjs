// A scratch repo driven by the built code-tdd stage and the real pb CLI: the agents are stand-ins that write files and
// their returns, and the runner runs each pb command for real. Shared by the live-path tests and the stop-family matrix.
import { execFile, execFileSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { rawBlockOf, keyInPrompt } from "./harness.mjs";
import { copyDirs } from "./cli-repo-fixture.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
export const CLI = join(ROOT, "cli", "pb.mjs");
export const STAGE_SCRIPT = join(ROOT, "workflows", "code-tdd.js");
const PB = `node ${ROOT}/cli/pb.mjs`;
const RUNS = join(".git", "test-runs.log");
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const SCENARIOS_KEY = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";

const tempDirs = [];
export const removeTempDirs = () => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
};

const noHome = realpathSync(mkdtempSync(join(tmpdir(), "pb-e2e-home-")));
tempDirs.push(noHome);
// No human answers in these runs unless a test says so: the stage's own recovery is what is under test.
export const gitEnv = () => ({ ...process.env, ...ISOLATED_GIT, HOME: noHome, XDG_CONFIG_HOME: noHome, PAIRINGBUDDY_SOLO: "", CLAUDE_CODE_ENTRYPOINT: "" });
export const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();

// The fake runner exits with the outcome set for the selected test, so a stand-in agent "fixes" a test by setting it.
// A failing test prints the message set for it, so two failures can look the same or differ.
const FAKE_TESTS = `
import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
// .git/slow: the next run takes that many milliseconds, as a long suite does, so a job outlives pb's wait for it.
if (existsSync(".git/slow")) { const ms = Number(readFileSync(".git/slow", "utf8")); rmSync(".git/slow"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
const picked = process.argv.slice(2).filter((word) => word !== "-rfE");
const shortSummary = process.argv.includes("-rfE");
const [selected] = picked;
appendFileSync(${JSON.stringify(RUNS)}, JSON.stringify(picked.length > 1 ? picked.join(" ") : selected) + "\\n");
let outcomes = JSON.parse(readFileSync(".git/outcomes.json", "utf8"));
let messages = outcomes.messages ?? {};
// needsFiles: a test that passes only while each named file holds its text (a test that uses a shared fixture).
const needsFiles = outcomes.needsFiles ?? {};
const opens = outcomes.opens ?? [];
delete outcomes.opens;
const registry = outcomes.registry;
delete outcomes.registry;
const movedTo = outcomes.inFile ?? {};
// versions: a test whose outcome follows the line its file holds, as an older test a task changes: { "file::name":
// { "<line>": [texts src.mjs needs] } }. A file holding none of the lines fails it.
const versions = outcomes.versions ?? {};
delete outcomes.versions;
// wrapper: a test that runs the listed files' tests through the runner, as a suite wrapper does; it fails when any of
// them fails, printing their failures under pytest's E lines.
const wrapper = outcomes.wrapper;
delete outcomes.wrapper;
// marks: a failing test also prints a "✖ name" line, as node --test does, so pb can read which tests failed.
const marks = outcomes.marks === true;
// noTestsIn: files a run of runs no test in, as node --test reports it: the file itself passes as one test.
const noTestsIn = outcomes.noTestsIn ?? [];
// flips: tests that fail on their first run, pass on the next, and so on, on the same tree (a flaky test).
const flips = outcomes.flips ?? [];
// skips: tests the runner skips unless a variable is set ({ "file::name": "VAR" }), as describe.skipIf(!process.env.VAR)
// does: such a run passes, naming the test SKIPPED.
const skips = outcomes.skips ?? {};
delete outcomes.skips;
// oddExit: every run exits 3 naming no test, as a runner pb calls wrongly does: pb's own check failed, not the code.
if (outcomes.oddExit === true) { console.log("usage: fake <file>"); process.exit(3); }
// junk: a file every run writes, as a coverage or cache file the repo does not ignore.
if (typeof outcomes.junk === "string") writeFileSync(outcomes.junk, "written by a test run\\n");
delete outcomes.junk;
delete outcomes.flips;
delete outcomes.messages;
delete outcomes.needsFiles;
delete outcomes.inFile;
delete outcomes.marks;
delete outcomes.noTestsIn;
const readText = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
// A test file holding BROKEN does not load: every run of it fails naming no test, as a syntax error does.
// node --test lists such a file as a failing test of its own name.
if (readText("tests/a.mjs").includes("BROKEN")) { console.log("SyntaxError: Unexpected identifier 'BROKEN' in tests/a.mjs:1"); console.log("✖ tests/a.mjs"); process.exit(1); }
// quiet: the runner names no test, failing or not, as a reporter that prints only counts does; a run given -rfE (pytest's
// short summary of failures and errors) names its failing tests again.
const quiet = outcomes.quiet === true && !shortSummary;
delete outcomes.quiet;
// selectedExit: a run of one test (file::name) exits with this code and names nothing, as a call the runner does not
// take does; a run of the file is as usual. zeroSelected: a run of one test passes saying it ran none.
const selectedExit = outcomes.selectedExit;
const zeroSelected = outcomes.zeroSelected === true;
delete outcomes.selectedExit;
delete outcomes.zeroSelected;
// Each holds for a run of several tests (a batch) as for one.
const onlyTests = picked.length > 0 && picked.every((one) => one.includes("::"));
if (typeof selectedExit === "number" && onlyTests) { console.log("usage: fake [file]"); process.exit(selectedExit); }
if (zeroSelected && onlyTests) { console.log("Ran 0 tests"); process.exit(0); }
// By content: a test passes when its file holds its real test and src.mjs holds the change, so undoing a step undoes
// its outcome too. A "msg:" line in src.mjs is the failure the test prints.
if (outcomes.byContent) {
  const read = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
  const tests = read("tests/a.mjs");
  const src = read("src.mjs");
  const said = /^msg: (.*)$/m.exec(src)?.[1];
  // A list of ids needs "the change"; a map names what each id needs in src.mjs.
  const needs = Array.isArray(outcomes.byContent) ? Object.fromEntries(outcomes.byContent.map((id) => [id, ["the change"]])) : outcomes.byContent;
  // inFile: ids whose test lives in another file than tests/a.mjs (a row the placeholders step moved).
  const fileOf = (id) => movedTo[id] ?? "tests/a.mjs";
  const holds = (id) => (movedTo[id] === undefined ? tests : read(movedTo[id])).split("\\n").some((line) => line === "real " + id || line.startsWith("real " + id + " "));
  outcomes = Object.fromEntries(Object.entries(needs).map(([id, wanted]) => [fileOf(id) + "::" + id, holds(id) && wanted.every((text) => src.includes(text)) ? 0 : 1]));
  messages = Object.fromEntries(Object.keys(outcomes).map((name) => [name, said ?? "AssertionError: " + name + " failed"]));
  // A test still at its placeholder fails as one: the "placeholder" line in its file is its failure.
  for (const name of Object.keys(outcomes)) {
    const [file, id] = name.split("::");
    if (read(file).split("\\n").includes("placeholder " + id)) messages[name] = "placeholder: not implemented";
  }
}
// registry: a test that lists the test folder and fails unless every test file there is named in the list file, as a
// suite list's guard does (a test that every JS test file is listed).
if (registry !== undefined) {
  const listed = readText(registry.list).split("\\n");
  const onDisk = readdirSync(registry.dir).filter((name) => name.endsWith(".mjs")).map((name) => registry.dir + "/" + name);
  const unlisted = onDisk.filter((file) => !listed.includes(file));
  outcomes[registry.test] = unlisted.length === 0 ? 0 : 1;
  messages[registry.test] = "AssertionError: add these to " + registry.list + ": " + unlisted.join(", ");
}
for (const [name, wanted] of Object.entries(needsFiles)) outcomes[name] = wanted.every(([path, text]) => readText(path).includes(text)) ? 0 : 1;
// opens: tests that open the file their own file names on an "opens <path>" line, and fail with ENOENT once it is gone, as
// a test still on a renamed path does.
for (const name of opens) {
  const target = /^opens (.+)$/m.exec(readText(name.split("::")[0]))?.[1] ?? "";
  outcomes[name] = target !== "" && existsSync(target) ? 0 : 1;
  messages[name] = "Error: ENOENT: no such file or directory, open '" + target + "'";
}
for (const [name, lines] of Object.entries(versions)) {
  const held = readText(name.split("::")[0]).split("\\n");
  const hit = Object.entries(lines).find(([line]) => held.includes(line));
  outcomes[name] = hit !== undefined && hit[1].every((text) => readText("src.mjs").includes(text)) ? 0 : 1;
}
if (wrapper !== undefined) {
  const failing = Object.entries(outcomes).filter(([name, code]) => code !== 0 && wrapper.files.some((file) => name.startsWith(file + "::")));
  outcomes[wrapper.test] = failing.length === 0 ? 0 : 1;
  messages[wrapper.test] = ["E       AssertionError: node --test failed:", ...failing.map(([name], i) => "E         not ok " + (i + 1) + " - " + name)].join("\\n");
}
if (flips.length > 0) {
  const counts = JSON.parse(readText(".git/flips.json") || "{}");
  for (const name of flips) {
    if (picked.length > 0 && !picked.some((one) => name.startsWith(one))) continue;
    counts[name] = (counts[name] ?? 0) + 1;
    outcomes[name] = counts[name] % 2 === 1 ? 1 : 0;
  }
  writeFileSync(".git/flips.json", JSON.stringify(counts));
}
if (picked.length > 0 && picked.every((one) => noTestsIn.includes(one))) {
  for (const one of picked) console.log("✔ " + one + " (1ms)");
  console.log("ℹ tests " + picked.length);
  process.exit(0);
}
for (const [name, variable] of Object.entries(skips)) {
  if (process.env[variable] || !(selected === undefined || picked.some((one) => name.startsWith(one)))) continue;
  console.log(name + " SKIPPED");
  outcomes[name] = 0;
}
if (!quiet) console.log("ran " + selected);
const failingHere = Object.entries(outcomes).filter(([name, code]) => code !== 0 && (selected === undefined || picked.some((one) => name.startsWith(one))));
if (quiet && failingHere.length > 0) console.log(failingHere.length + " failing");
for (const [name, code] of Object.entries(quiet ? {} : outcomes)) if (code === 0 && marks && (selected === undefined || picked.some((one) => name.startsWith(one)))) console.log("✔ " + name);
for (const [name, code] of Object.entries(quiet ? {} : outcomes)) if (code !== 0 && (selected === undefined || picked.some((one) => name.startsWith(one)))) {
  if (marks || shortSummary) console.log((shortSummary ? "FAILED " : "✖ ") + name);
  console.log(messages[name] ?? ("AssertionError: " + name + " failed"));
}
if (selected === undefined) process.exit(Object.values(outcomes).some((code) => code !== 0) ? 1 : 0);
// Several files or tests (a batch of the closed tests): every test named or under any of them, as a real runner's run of
// several does; a test it does not know fails the run, as one test alone would.
if (picked.length > 1) {
  const named = Object.entries(outcomes).filter(([name]) => picked.some((one) => name === one || name.startsWith(one + "/") || name.startsWith(one + "::")));
  const unknown = picked.some((one) => one.includes("::") && !Object.hasOwn(outcomes, one));
  process.exit(unknown ? 5 : named.some(([, code]) => code !== 0) ? 1 : 0);
}
// A directory or a file selects every test under it, as a real runner's full or per-file run does.
const under = Object.entries(outcomes).filter(([name]) => name.startsWith(selected + "/") || name.startsWith(selected + "::"));
if (under.length > 0) process.exit(under.some(([, code]) => code !== 0) ? 1 : 0);
const inFile = Object.entries(outcomes).filter(([name]) => name.startsWith(selected + "::")).map(([, code]) => code);
if (inFile.length > 0) process.exit(inFile.some((code) => code !== 0) ? 1 : 0);
// A file with no test in it passes, as node --test does: a helper the config's pattern also matches.
if (!Object.hasOwn(outcomes, selected) && !selected.includes("::") && existsSync(selected)) process.exit(0);
process.exit(Object.hasOwn(outcomes, selected) ? outcomes[selected] : 5);
`;

export const runsOf = (repo) => readFileSync(join(repo.dir, RUNS), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));

export const row = (id) => ({ test_id: id, test_case_id: id, scenario_id: "s1", runner_id: "fake", test_file: "tests/a.mjs", test_function: id });

// runners: more runners for the test-config, beside the fake one (another test folder, another call form).
// config: more top-level test-config fields (wrapper_tests, say).
// The seed commit is the same for every repo, so git builds it once per test process and each repo copies it (copyDirs).
let seed = null;
function seedRepo() {
  if (seed !== null) return seed;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-e2e-seed-")));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "feature");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "tests", "a.mjs"), "seed\n");
  writeFileSync(join(dir, "src.mjs"), "seed\n");
  writeFileSync(join(dir, "fake.mjs"), FAKE_TESTS);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  seed = { dir, remoteDir: null };
  return seed;
}

export function makeRepo({ ids = ["t0", "t1"], taskType = "bug_fix", runners = {}, config = {}, policy = { mode: "", source: "" } } = {}) {
  const { dir } = copyDirs(seedRepo());
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  // An open unit based at the seed, so a cycle's snapshot has a subject.
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ branch: "feature", baseSha: git(dir, "rev-parse", "HEAD"), tasks: [] }));
  const runner = { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [], selector_template: ["{test_file}::{test_function}"] };
  const configText = JSON.stringify({ source_directory: ".", runners: { fake: runner, ...runners }, default_runner: "fake", ...config });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType,
    owner: { sessionId: null, lastSeen: null }, task: "Task 1", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy,
    stage: { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [{ name: "code-scenarios", status: "done", attempt: 1 }], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
  });
  const repo = {
    dir,
    ledger: () => readLedger(ledgerPath),
    write: (name, text) => writeFileSync(join(dir, name), text),
    outcomes: (next) => writeFileSync(join(dir, ".git", "outcomes.json"), JSON.stringify(next)),
    artifact: (key, content) => writeFileSync(join(taskDir, "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", ...content })),
  };
  repo.outcomes(Object.fromEntries(ids.map((id) => [`tests/a.mjs::${id}`, 1])));
  repo.artifact(SCENARIOS_KEY, { scenarios: [{ scenario_id: "s1", description: "the change", test_cases: ids.map((id) => ({ test_case_id: id, description: id })) }], ...(taskType === "bug_fix" ? { family: [], family_none_reason: "no other place shares the mechanism" } : {}) });
  return repo;
}

// The runner runs every pb command of its prompt for real, in order, and stops at the first that fails, as the runner
// agent does. What it says it saw is its own words (runnerSays may garble them); the runner-return hook then puts pb's
// own record in their place, as it does live, so the stage reads what pb printed. Async, so cases run side by side.
function pbOnce(cwd, args, env = gitEnv()) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", timeout: 60_000, env }, (error, stdout, stderr) => {
      resolve({ status: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

const HOOK = join(ROOT, "hooks", "runner-return.mjs");

function runnerReturnHook(cwd, toolInput, env, agentType = "pairingbuddy:runner") {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [HOOK], { cwd, encoding: "utf8", timeout: 120_000, env }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout.trim() === "" ? toolInput : JSON.parse(stdout).hookSpecificOutput.updatedInput);
    });
    child.stdin.end(JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "StructuredOutput", agent_type: agentType, cwd, session_id: "real-cli-repo", tool_input: toolInput }));
  });
}

async function runPb(repo, prompt, env, pbKey, runnerSays = (output) => output) {
  const printed = [];
  let code = 0;
  for (const line of rawBlockOf(prompt, "commands").split("\n")) {
    const args = line.replace(`${PB} `, "").split(" ");
    const { status, stdout, stderr } = await pbOnce(repo.dir, args, env);
    code = status;
    printed.push(status === 0 ? stdout : stderr);
    if (status !== 0) break;
  }
  return runnerReturnHook(repo.dir, { pb_key: pbKey, cli_exit_code: code, cli_output: runnerSays(printed.join("")) }, env);
}

// Each stand-in agent does its step to the repo and writes its return, as the real agent and its hooks do: the return goes
// through the real runner-return hook, which judges a build agent's return as it lands (pb_call). An act that
// returns null stands for an agent that came back with nothing: no return is written.
// env, when given, is the whole environment pb runs with (a repo from another fixture, a gh stand-in first on PATH).
// runnerSays, when given, is what the runner makes of pb's words before it returns them: the hook replaces them all the same.
// hookless, when given, names the returns whose hook never answered (killed at its timeout, say): a runner runs their step.
export function agents(repo, act, env = undefined, { runnerSays, hookless = () => false } = {}) {
  return async (prompt, opts) => {
    const pbKey = keyInPrompt(prompt);
    if (opts.agentType === "pairingbuddy:runner") return runPb(repo, prompt, env ?? gitEnv(), pbKey, runnerSays);
    const content = act(opts.agentType.replace("pairingbuddy:", ""), pbKey, prompt);
    if (content === null) return null;
    repo.artifact(pbKey, content);
    if (hookless(pbKey)) return { pb_key: pbKey, ambiguity: "", ...content };
    return runnerReturnHook(repo.dir, { pb_key: pbKey, ambiguity: "", ...content }, env ?? gitEnv(), opts.agentType);
  };
}
