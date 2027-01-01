// pb test: what to run, from the human-owned test-config and the tests artifact, and how to run it. The command is
// split into words here and spawned with no shell, in a process group of its own. Node built-ins only.
import { missingChecks } from "./check-detect.mjs";
import { spawn } from "node:child_process";
import { projectEnv } from "./child-env.mjs";
import { setupEnv } from "./compose-project.mjs";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, globSync, readFileSync, readdirSync } from "node:fs";
import { constants } from "node:os";
import { basename, isAbsolute, join, posix, relative } from "node:path";

import { isOutside } from "./checkpoint.mjs";
import { RUN_TOKEN_ENV, runTokenEnv, stopTree } from "./process-tree.mjs";
import { alternatives, matchesGlob } from "./glob-match.mjs";
import { relatedTestFiles } from "./related-tests.mjs";
import { runsAgain, settleFlaky } from "./flaky.mjs";
import { returnFileKey } from "./stages.mjs";
import { applyRenames } from "./test-renames.mjs";
import { declaresTest } from "./test-names.mjs";
import { isClosedCycle } from "./cycle-route.mjs";
import { humanCommand } from "./verbs.mjs";
import { diagnosticOf } from "./failure-signature.mjs";
import { isKnownConfig, recordConfigChange } from "./config-known.mjs";
import { keepConfigSeen } from "./config-seen.mjs";
import { configFileOf } from "./plan-store.mjs";
import { literalName, namePattern, namesIn, ranCounts, ranFewer, selectionNotRun, skippedIn } from "./ran-tests.mjs";

// A suite runs as a detached job (shared-node/long-job.mjs), so no Bash call's cap bounds it: the limit is what stops a
// runner that hangs. 540s cut off pb's own ten-minute full suite (T11w, 2026-12-12), and 1800s let a node runner with no
// limit hang on broken code for 23 minutes (2026-12-16): a runner slower than this sets timeout_seconds of its own.
export const DEFAULT_TIMEOUT_SECONDS = 900;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
// How long one new test may take on its own at its RED before it goes back to be a fast unit test (a runner's
// max_test_seconds). A test that sets up whole repos or runs the CLI end to end is a wiring test, and a build needs few.
export const DEFAULT_MAX_TEST_SECONDS = 5;
const DEFAULT_FAILURE_EXIT_CODES = [1];
const EXCERPT_BYTES = 8192;
// The tail of a run kept per test: enough for the failure line. The ledger holds two per test, and the main context
// reads one per test in the report.
const CYCLE_EXCERPT_CHARS = 1024;
// How long a finished process's output may keep arriving, when something it left behind holds the pipes open.
const DRAIN_MS = 1000;
const FORWARDED_SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"];
const TESTS_ROLE = "create-test-placeholders";
// What a test command reads as an option rather than a file: a flag, or pytest's @file of more arguments.
const NOT_A_FILE_NAME = /^[-@]/;
// create-test-placeholders-result.schema.json holds both. A model's return may not have met the schema, so they hold
// here too. A selector word is built from these, so `::` may only ever walk down inside the one file: a class path.
const TEST_FILE = /^(?![/@-])(?!.*::)[^\r\n]+$/;
const TEST_FUNCTION = /^(?![-@])(?:(?!.*::)[^\r\n]+|[A-Za-z_]\w*(?:::[A-Za-z_]\w*)+)$/;
const TEST_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SELECTOR_FIELDS = ["test_file", "test_function"];
const SELECTOR_FIELD = /\{([^{}]*)\}/g;

export class TestRunRefused extends Error {}
// The human changed test-config.json after the run pinned it: a wait on the human, not a broken step.
export class ConfigHashChanged extends TestRunRefused {}
// A test row whose file no runner of test-config.json takes: no try of the step mends that, only a runner the config lacks.
// instead: the file a runner whose folder holds it takes (coveringTestFile), where its tests go; null when none.
export class NoRunnerTakes extends TestRunRefused {
  constructor(row, config) {
    super(`no runner in test-config.json takes the test file ${row.test_file} (no runner's test_directory and file_pattern hold it), so its tests could never run`);
    Object.assign(this, { row, file: row.test_file, instead: coveringTestFile(config, posix.normalize(row.test_file)) });
  }
}

// ---------- test-config ----------

// Whitespace separates words, and single or double quotes group them. Nothing else means anything.
export function tokenize(command) {
  const words = [];
  let word = null;
  let quote = null;
  for (const ch of command) {
    if (quote !== null) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      word ??= "";
    } else if (/\s/.test(ch)) {
      if (word !== null) words.push(word);
      word = null;
    } else word = (word ?? "") + ch;
  }
  if (quote !== null) throw new TestRunRefused(`the test command has an unterminated quote: ${command}`);
  if (word !== null) words.push(word);
  return words;
}

const configPathOf = (root) => configFileOf(root, "test-config.json");

function configBytes(path) {
  if (!existsSync(path)) throw new TestRunRefused(`missing ${path}`);
  return readFileSync(path);
}

const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex");

function parsedConfig(path, bytes) {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new TestRunRefused(`${path} is not valid JSON`);
  }
}

// The hash covers the bytes that are parsed, so the file cannot change between the two.
// A change to the file is the human's own, as the gate lets no session write it (shared-node/gate-rules.mjs): one every test
// run can use is recorded as known and used from then on, never asked; one that cannot be used is refused as feedback.
export function readTestConfig(root, configHash) {
  const path = configPathOf(root);
  const bytes = configBytes(path);
  if (!isKnownConfig(root, "test-config.json", configHash, hashOf(bytes))) {
    if (typeof configHash !== "string") throw new ConfigHashChanged(`the config hash changed: ${path} is not the file this run opened with, and the run pinned none`);
    fullSuitePlans(parsedConfig(path, bytes));
    recordConfigChange(root, { file: "test-config.json", oldHash: configHash, newHash: hashOf(bytes), how: "the human's own edit" });
  }
  // The copy a run read as good, so an ask about a later change can show what changed (shared-node/config-seen.mjs).
  keepConfigSeen(root, bytes);
  return parsedConfig(path, bytes);
}

// The hash a run may pin: only that of a config every test run can use, since a run cannot change what it pinned.
export function validatedConfigHash(root) {
  const path = configPathOf(root);
  const bytes = configBytes(path);
  fullSuitePlans(parsedConfig(path, bytes));
  keepConfigSeen(root, bytes);
  return hashOf(bytes);
}

function commandWords(id, { command }) {
  const words = typeof command === "string" ? tokenize(command) : [];
  if (!words[0]) throw new TestRunRefused(`runner ${id} has no command`);
  return words;
}

function failureCodes(id, { failure_exit_codes: codes = DEFAULT_FAILURE_EXIT_CODES }) {
  if (!Array.isArray(codes) || codes.length === 0 || !codes.every((code) => Number.isInteger(code) && code > 0)) {
    throw new TestRunRefused(`runner ${id} needs failure_exit_codes to be a list of positive integers`);
  }
  return codes;
}

function timeoutMs(id, { timeout_seconds: seconds = DEFAULT_TIMEOUT_SECONDS }) {
  if (typeof seconds !== "number" || !(seconds > 0) || seconds * 1000 > MAX_TIMEOUT_MS) {
    throw new TestRunRefused(`runner ${id} needs timeout_seconds to be a positive number of seconds`);
  }
  return seconds * 1000;
}

function maxTestSeconds(id, { max_test_seconds: seconds = DEFAULT_MAX_TEST_SECONDS }) {
  if (typeof seconds !== "number" || !(seconds > 0) || !Number.isFinite(seconds)) throw new TestRunRefused(`runner ${id} needs max_test_seconds to be a positive number of seconds`);
  return seconds;
}

function selectorTemplate(id, { selector_template: template }) {
  if (template === undefined) return null;
  const words = Array.isArray(template) ? template : [];
  const fields = words.filter((word) => typeof word === "string").flatMap((word) => [...word.matchAll(SELECTOR_FIELD)].map(([, field]) => field));
  const usable = words.length > 0 && words.every((word) => typeof word === "string") && fields.every((field) => SELECTOR_FIELDS.includes(field)) && fields.includes("test_function");
  if (!usable) throw new TestRunRefused(`runner ${id} needs selector_template to be a list of words that name {test_function}, and may name {test_file}`);
  return words;
}

// How a runner takes several test files: "list", all in one run; "file", one run per file; "suite", only its whole run.
// "pair" is read from a template whose file and name are two bare words (`mod-test-one.mjs <file> <name>`): its second
// word is a name, so one file runs alone and several run as its whole run. Never a file in a name's slot (2026-12-05).
const FILES_FORMS = ["list", "file", "suite"];

// A word that sets a flag and takes the next word as its value ("-t", "--grep"), as against one that holds its own value
// ("--test-name-pattern=x") or stands alone.
const takesValue = (word) => /^-/.test(word) && !word.includes("=");
const bareSlot = (template, i) => !/^-/.test(template[i]) && !(i > 0 && takesValue(template[i - 1]));

// What a runner's own words say of its files, or its files_form when the human set one.
export function filesForm(runner) {
  const set = runner?.files_form;
  if (set !== undefined) return set;
  const template = runner?.selector_template;
  if (!Array.isArray(template)) return "list";
  const nameAt = template.findIndex((word) => typeof word === "string" && word.includes("{test_function}"));
  const fileAt = template.findIndex((word) => typeof word === "string" && word.includes("{test_file}"));
  if (nameAt === -1 || !bareSlot(template, nameAt) || nameAt === fileAt) return "list";
  return fileAt === -1 ? "suite" : bareSlot(template, fileAt) ? "pair" : "suite";
}

function checkedFilesForm(id, runner) {
  if (runner.files_form !== undefined && !FILES_FORMS.includes(runner.files_form)) throw new TestRunRefused(`runner ${id} needs files_form to be one of ${FILES_FORMS.join(", ")}`);
  return filesForm(runner);
}

function checkedRunner(config, id) {
  const runners = config?.runners ?? {};
  if (!Object.hasOwn(runners, id)) throw new TestRunRefused(`runner ${id} is not in test-config.json`);
  const runner = runners[id];
  const { run_args: runArgs, test_directory: testDirectory } = runner;
  if (!Array.isArray(runArgs) || !runArgs.every((arg) => typeof arg === "string")) throw new TestRunRefused(`runner ${id} needs run_args to be a list of strings`);
  if (typeof testDirectory !== "string" || testDirectory === "") throw new TestRunRefused(`runner ${id} needs a test_directory`);
  return { id, command: commandWords(id, runner), runArgs, testDirectory, failureCodes: failureCodes(id, runner), timeoutMs: timeoutMs(id, runner), maxTestSeconds: maxTestSeconds(id, runner), template: selectorTemplate(id, runner), filesForm: checkedFilesForm(id, runner), parseCommand: parseCommandOf(id, runner) };
}

// The runner's own cheap check that its test files parse, as words, or null when it names none.
function parseCommandOf(id, { parse_command: command }) {
  if (command === undefined) return null;
  const words = typeof command === "string" ? tokenize(command) : [];
  if (words.length === 0) throw new TestRunRefused(`runner ${id} needs parse_command to be a non-empty command, to which pb adds the test files a step changed`);
  return words;
}

// How long a runner's parse_command may take: it is a cheap check, never a test run.
export const PARSE_TIMEOUT_MS = 120_000;

// The runs that check a step's changed test files parse, one per runner naming parse_command, each given its own files;
// and the files no runner's parse_command takes, which pb's own check reads (shared-node/parse-check.mjs).
export function parsePlans(config, files) {
  const plans = [];
  const own = [];
  const byRunner = new Map();
  for (const file of files) {
    const id = runnerIdOfTestFile(config, file);
    const words = id === null ? null : checkedRunner(config, id).parseCommand;
    if (words === null) own.push(file);
    else byRunner.set(id, [...(byRunner.get(id) ?? []), file]);
  }
  for (const [id, own] of byRunner) plans.push({ runner: id, argv: [...checkedRunner(config, id).parseCommand, ...own], failureCodes: DEFAULT_FAILURE_EXIT_CODES, timeoutMs: PARSE_TIMEOUT_MS, files: own });
  return { plans, own };
}

// One pass over each word, so a name that holds a field's own spelling stays that name. A row cannot start a word with
// a flag: checkRow refused it. A templated name (`handles %s`, `$label`) selects the cases it expands to: in a pattern its
// placeholders are wildcards (shared-node/ran-tests.mjs), and a literal pytest id drops a templated parameter part.
const nameWord = (name, pattern) => (pattern ? namePattern(name) : literalName(name));
const filledWord = (word, row, pattern) => word.replace(SELECTOR_FIELD, (_, field) => (field === "test_function" ? nameWord(row[field], pattern) : row[field]));

// Flags whose value a runner reads as a regex (jest/vitest -t, node --test-name-pattern, go -run, mocha --grep): a name
// there is escaped, or `*` and `()` match nothing (live, 2026-12-22). A bare word or pytest's file::name is literal.
const PATTERN_FLAG = /^(?:-t|--testNamePattern|--test-name-pattern|-run|--grep|-g|--filter)$/;
const inPattern = (template, i) => (template[i].includes("=") && PATTERN_FLAG.test(template[i].split("=")[0])) || (i > 0 && PATTERN_FLAG.test(template[i - 1]));

const selectorWords = ({ template }, row) => template.map((word, i) => filledWord(word, row, inPattern(template, i)));

const planFor = (runner, paths) => ({ runner: runner.id, argv: [...runner.command, ...paths, ...runner.runArgs], failureCodes: runner.failureCodes, timeoutMs: runner.timeoutMs });

// node --test, given a folder, runs every .mjs and .js file in it, helpers that wait on stdin included, so a full run can
// hang until its timeout. A runner whose command takes plain files gets its file_pattern as one glob, which node expands
// itself, leaving node_modules out; pytest and the rest pick their own tests from the folder. pb never puts a list that
// grows with the repo on a command line (live, 2026-12-30: a file per word stopped the full suite with spawn E2BIG).
const takesFiles = ({ command }) => basename(command[0]) === "node" && command.includes("--test");

// The words a full run names its tests by: a pattern with no slash matches a file name anywhere under the folder.
const takesGlob = (runner, filePattern) => takesFiles(runner) && typeof filePattern === "string" && filePattern !== "";
function suitePaths(runner, filePattern) {
  if (!takesGlob(runner, filePattern)) return [runner.testDirectory];
  return [filePattern.includes("/") ? filePattern.replace(/^\//, "") : `${posix.join(runner.testDirectory, "**")}/${filePattern}`];
}

// A runner's part of the full suite, its own files only (ownerOf): its glob when it owns every file node expands it to,
// else each file it owns on its own, so no list that grows with the repo reaches a command line.
function suitePlans(runner, filePattern, owner, root) {
  const [glob] = suitePaths(runner, filePattern);
  const reached = takesGlob(runner, filePattern) ? globSync(glob, { cwd: root, exclude: (path) => basename(path) === "node_modules" }) : [];
  const owned = reached.filter((file) => owner(file) === runner.id);
  return owned.length === reached.length ? [planFor(runner, [glob])] : owned.map((file) => planFor(runner, [file]));
}

// The tiers of a whole-suite run. "full" is the suite a task ends and a unit publishes on (pb test --full, the baseline,
// the mend and rebase runs); "step" is the suite pb runs at every step's commit. They differ only by each runner's
// full_env, set on the full tier alone, so a project can keep its slowest tests out of the step suite. Full is the
// default: a caller that forgets the tier runs more, never less.
export const SUITE_TIERS = Object.freeze(["full", "step"]);

// A runner's full_env: an object of variable names to string values, or none.
function fullEnvOf(id, runner) {
  const env = runner.full_env;
  if (env === undefined) return undefined;
  const isMap = env !== null && typeof env === "object" && !Array.isArray(env);
  if (!isMap || !Object.entries(env).every(([name, value]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && typeof value === "string")) {
    throw new TestRunRefused(`runner ${id} needs full_env to be an object of variable names to string values`);
  }
  return { ...env };
}

// The environment a test its runner skipped can run in: the runner's full_env (its full tier's, an integration database
// say), with the plan to run it again under it; null when the runner names none or the run skipped nothing of the row.
// A skipped test is neither passing nor covering, so pb runs it where it can run before it judges it.
export function skippedRerun(config, row, plan, run) {
  const env = fullEnvOf(row.runner_id, config.runners?.[row.runner_id] ?? {});
  const why = ranNoTest(plan, run, row);
  return env === undefined || why === null || !why.includes("skipped") ? null : { ...plan, env };
}

// The plan to run a test in its runner's full tier from its first run: its runner's full_env (none: an empty one) when its
// file matches a glob of the runner's full_test_files, the test files that need the full environment; null otherwise.
export function fullTierRun(config, row, plan) {
  const env = fullTierEnv(config, row.runner_id, row.test_file);
  return env === null ? null : { ...plan, env };
}

// The one environment choice for a test file pb runs on its own or with its related files (RED, GREEN, a recheck, a
// step's narrow run): its runner's full_env (none: an empty one) when the file matches a glob of the runner's
// full_test_files; null when it runs on the fast tier.
export function fullTierEnv(config, runnerId, file) {
  const runner = config.runners?.[runnerId] ?? {};
  const globs = runner.full_test_files;
  if (globs === undefined) return null;
  if (!Array.isArray(globs) || !globs.every((glob) => typeof glob === "string" && glob !== "")) throw new TestRunRefused(`runner ${runnerId} needs full_test_files to be a list of globs`);
  if (!globs.some((glob) => matchesGlob(glob, posix.normalize(file)))) return null;
  return fullEnvOf(runnerId, runner) ?? {};
}

// The plan to run again in its runner's full tier a step's run of test files that ran no test (they skipped): the plan
// under the runner's full_env, or null when the runner names none, the plan already had it, or it ran some test.
export function narrowRerun(config, plan, run) {
  if (plan.env !== undefined || run.ranNone !== true) return null;
  const env = fullEnvOf(plan.runner, config.runners?.[plan.runner] ?? {});
  return env === undefined ? null : { ...plan, env, fullTier: plan.runner };
}

// Every configured runner, so the evidence for the whole suite covers the whole suite. root: where the run's files are,
// for a runner that is given its test files by name. tier: one of SUITE_TIERS.
export function fullSuitePlans(config, root, tier = "full") {
  if (!SUITE_TIERS.includes(tier)) throw new TestRunRefused(`a whole-suite run needs a tier of ${SUITE_TIERS.join(" or ")}, got ${JSON.stringify(tier)}`);
  checkedRunner(config, config?.default_runner);
  const tests = Object.keys(config.runners).flatMap((id) => {
    const env = fullEnvOf(id, config.runners[id]);
    return suitePlans(checkedRunner(config, id), config.runners[id].file_pattern, ownerOf(config), root).map((plan) => (tier === "full" && env !== undefined ? { ...plan, env } : plan));
  });
  setupWords(config);
  fixWords(config);
  return [...tests, ...lintPlans(config)];
}

// The usual test file names, for a runner whose config names no file_pattern.
export const USUAL_TEST_FILE = /(?:^|\/)(?:test_[^/]*\.py|[^/]*_test\.(?:py|go)|[^/]*\.(?:test|spec)\.[cm]?[jt]sx?)$/;
const isGoRunner = ({ command }) => basename(command[0]) === "go";
const inFolder = (directory, path) => directory === "." || path.startsWith(`${directory.replace(/^\.\/|\/$/g, "")}/`);

function runnerTakes(runner, filePattern, path) {
  if (isGoRunner(runner)) return /_test\.go$/.test(path);
  if (!inFolder(runner.testDirectory, path)) return false;
  return typeof filePattern === "string" && filePattern !== "" ? matchesGlob(filePattern, path) : USUAL_TEST_FILE.test(path);
}

// Where a test goes whose row names a helper in a runner's folder (live 2026-12-22): the sibling the runner's pattern takes,
// same extension; null for a file named as a test (it needs a runner of its own), or when no runner's folder holds it.
export function coveringTestFile(config, path) {
  if (USUAL_TEST_FILE.test(path)) return null;
  const ext = posix.extname(path);
  const stem = posix.basename(path, ext);
  const at = (name) => posix.join(posix.dirname(path), name);
  for (const [id, { file_pattern: pattern }] of Object.entries(config.runners)) {
    const runner = checkedRunner(config, id);
    if (!inFolder(runner.testDirectory, path)) continue;
    const forms = typeof pattern === "string" && pattern !== "" ? alternatives(pattern.split("/").at(-1)) : [`*.test${ext}`, `test_*${ext}`];
    const name = forms.map((form) => form.replace("*", stem)).find((one) => one.endsWith(ext) && runnerTakes(runner, pattern, at(one)));
    if (name !== undefined) return at(name);
  }
  return null;
}

// The id of the one owner of a test file: the first runner whose folder and file_pattern take it, or null. Every run asks
// it (a narrow run, RED and GREEN, the full suite), so a runner whose pattern overlaps another's never runs its files.
function ownerOf(config) {
  const runners = Object.keys(config.runners).map((id) => [checkedRunner(config, id), config.runners[id].file_pattern]);
  return (path) => runners.find(([runner, pattern]) => runnerTakes(runner, pattern, path))?.[0].id ?? null;
}

export function isTestFileOf(config) {
  const owner = ownerOf(config);
  return (path) => owner(path) !== null;
}

// The test files among files that a change to file reaches: by the one ownership rule and related_tests (related-tests.mjs).
export const testFilesOf = (config, file, files) => relatedTestFiles({ changed: [file], touched: [], repoFiles: files, isTest: isTestFileOf(config), related: relatedOf(config) }).files;

// ---------- what a step inside the build runs ----------

// The project's related_tests: [{ source: glob, tests: [glob] }], each test glob able to name {stem} and {dir}.
function relatedOf({ related_tests: related }) {
  if (related === undefined) return [];
  const usable = Array.isArray(related) && related.every((entry) => entry !== null && typeof entry === "object" && typeof entry.source === "string" && entry.source !== "" && Array.isArray(entry.tests) && entry.tests.length > 0 && entry.tests.every((glob) => typeof glob === "string" && glob !== ""));
  if (!usable) throw new TestRunRefused('test-config.json needs related_tests to be a list of { "source": a glob, "tests": a list of globs that may name {stem} and {dir} }');
  return related;
}

function lintChangedOf({ lint_changed_commands: commands }) {
  if (commands === undefined) return null;
  const words = Array.isArray(commands) ? commands.map((command) => (typeof command === "string" ? tokenize(command) : [])) : [];
  if (words.length === 0 || words.some((argv) => argv.length === 0)) throw new TestRunRefused("test-config.json needs lint_changed_commands to be a list of commands, each a non-empty string, to which pb adds the files a step changed");
  return words;
}

// The id of the runner that owns test file path (ownerOf), or null when none does.
export function runnerIdOfTestFile(config, path) {
  return ownerOf(config)(path);
}

// The plans that run a runner's reached files. go takes packages; a runner that takes no files (files_form suite) runs
// whole, on its fast tier; one whose bare words are a file and a name runs each file on its own.
function narrowRunnerPlans(runner, files, filePattern, root, notes) {
  if (isGoRunner(runner)) return [planFor(runner, [...new Set(files.map((file) => `./${file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "."}`))])];
  if (runner.filesForm === "suite") {
    notes.push(`runner ${runner.id} takes no test files (files_form suite), so it ran whole, on its fast tier`);
    return [planFor(runner, suitePaths(runner, filePattern))];
  }
  if (runner.filesForm === "file" || runner.filesForm === "pair") return files.map((file) => planFor(runner, [file]));
  return [planFor(runner, files)];
}

// What a step inside the build runs before its commit (a fix, a docs update, a refactoring step): the test files the task
// touched and those the step's change reaches (shared-node/related-tests.mjs), each by its runner in a form it takes, on
// its fast tier but for a file its runner's full_test_files names (fullTierEnv); lint_changed_commands on the files the step changed; and every lint_commands check none of those
// covers, whole (a type check, a build). Never the whole test suite, never the slow tier: the full suite runs at the
// task's end. When the step changed code pb finds no test for and nothing else is there
// to run, pb cannot narrow: each runner's fast tier runs (the step tier), and the record says why.
// changed: the files the step changed; touched: the files the task's commits changed; repoFiles: the files there now;
// root: where they are, for a runner that runs whole. Returns { plans, narrow: { files, unmapped, notes, fallback? } }.
export function narrowPlans(config, { changed, touched, repoFiles, root }) {
  checkedRunner(config, config?.default_runner);
  const runners = Object.keys(config.runners).map((id) => ({ runner: checkedRunner(config, id), filePattern: config.runners[id].file_pattern }));
  const related = relatedOf(config);
  const lintChanged = lintChangedOf(config);
  const owner = ownerOf(config);
  const { files, unmapped } = relatedTestFiles({ changed, touched, repoFiles, isTest: (path) => owner(path) !== null, related });
  const notes = [];
  const present = new Set(repoFiles);
  const lintFiles = [...new Set(changed)].filter((path) => present.has(path));
  const changedLint = lintChanged === null || lintFiles.length === 0 ? [] : lintChanged.map((argv) => ({ runner: LINT_RUNNER, argv: [...argv, ...lintFiles], failureCodes: DEFAULT_FAILURE_EXIT_CODES, timeoutMs: DEFAULT_TIMEOUT_SECONDS * 1000 }));
  // Every final check runs before a step's commit, not only the tests: a fix that broke the type check was kept, and the
  // next stage start stopped on pb's own commit. A whole-repo check (a type check, a build) runs whole; one a
  // lint_changed_commands entry already covers runs on the changed files only.
  const lint = [...changedLint, ...lintPlans(config).filter(({ argv }) => !(lintChanged ?? []).some((changedArgv) => changedArgv.every((word, i) => argv[i] === word)))];
  if (unmapped.length > 0) notes.push(`pb found no test file for ${unmapped.join(", ")} by its name or related_tests`);
  if (files.length === 0 && unmapped.length > 0) {
    const fallback = `pb could not narrow: no test file for ${unmapped.join(", ")} by its name or related_tests, and the task touched no test file, so each runner ran whole on its fast tier (no full_env)`;
    return { plans: [...fullSuitePlans(config, root, "step").filter(({ runner }) => runner !== LINT_RUNNER), ...lint], narrow: { files, unmapped, notes, fallback } };
  }
  // A file the runner's full_test_files names runs in its full tier (fullTierEnv), as at RED and GREEN, marked fullTier
  // for the full setup pb runs first. A runner that runs whole or by package cannot set one file apart.
  const plans = runners.flatMap(({ runner, filePattern }) => {
    const own = files.filter((file) => owner(file) === runner.id);
    if (own.length === 0) return [];
    const byFile = !isGoRunner(runner) && runner.filesForm !== "suite";
    const full = byFile ? own.filter((file) => fullTierEnv(config, runner.id, file) !== null) : [];
    const fast = own.filter((file) => !full.includes(file));
    const env = full.length === 0 ? null : fullTierEnv(config, runner.id, full[0]);
    return [
      ...(fast.length === 0 ? [] : narrowRunnerPlans(runner, fast, filePattern, root, notes)),
      ...(full.length === 0 ? [] : narrowRunnerPlans(runner, full, filePattern, root, notes).map((plan) => ({ ...plan, env, fullTier: runner.id }))),
    ];
  });
  return { plans: [...plans, ...lint], narrow: { files, unmapped, notes } };
}

// The run of one test's own file, by the test's runner in a form it takes: what pb asks when a run of the test alone
// cannot be read (it failed naming no test). Its runner's whole run when the runner takes no file; go takes packages, so
// a go runner runs its whole folder.
export function ownFilePlan(config, { runner_id: id, test_file: file }, root) {
  const runner = checkedRunner(config, id);
  if (isGoRunner(runner)) return planFor(runner, [runner.testDirectory]);
  return runner.filesForm === "suite" ? wholeRunnerPlan(config, id, root) : planFor(runner, [file]);
}

// The whole run of a runner, in the form pb's full suite uses: the form pb trusts when a run of named files cannot be read.
export function wholeRunnerPlan(config, id, root) {
  const runner = checkedRunner(config, id);
  return planFor(runner, suitePaths(runner, config.runners[id].file_pattern));
}

// The project's lint and format checks run with the full suite, so a clean suite means a clean build: a commit the
// repo's hook would refuse, or a pull request on code its CI would reject, never starts from a "passing" suite.
const LINT_RUNNER = "lint";

// Where a repo keeps checks it runs at commit. They are named, not run: a hook may fix files in place (ruff --fix, a
// formatter), and a check that rewrites the tree is no check.
const COMMIT_HOOK_FILES = [".pre-commit-config.yaml", ".husky/pre-commit"];

// What a full run's record says when the project names no lint, or leaves one of its own checks out, so a suite that
// checked less than CI does is never read as clean.
export function lintNote(config, root) {
  const commands = config.lint_commands;
  const missing = root === undefined ? [] : missingChecks(config, root);
  if (missing.length > 0) return { lint: `the full suite does not run these checks of the project: ${missing.join(", ")}; add them to lint_commands in test-config.json (while it is pinned: pb config propose)` };
  if (commands !== undefined) return {};
  const hook = COMMIT_HOOK_FILES.find((file) => root !== undefined && existsSync(join(root, file)));
  return { lint: hook ? `no lint configured: ${hook} runs checks at commit that the full suite does not; add them to lint_commands in test-config.json` : "no lint configured" };
}

// A list of commands, each split into words, refused unless each is a non-empty string. [] when the key is not set.
function commandList(config, key) {
  const commands = config[key];
  if (commands === undefined) return [];
  const words = Array.isArray(commands) ? commands.map((command) => (typeof command === "string" ? tokenize(command) : [])) : [];
  if (words.length === 0 || words.some((argv) => argv.length === 0)) throw new TestRunRefused(`test-config.json needs ${key} to be a list of commands, each a non-empty string`);
  return words;
}

// The setup_commands that make a fresh checkout ready to run its tests (shared-node/ready.mjs), each as its words.
export const setupWords = (config) => commandList(config, "setup_commands");
// The fix_commands that fix what the lint and format checks find (a formatter in write mode, lint --fix), each as its words.
export const fixWords = (config) => commandList(config, "fix_commands");

function lintPlans(config) {
  return commandList(config, "lint_commands").map((argv) => ({ runner: LINT_RUNNER, argv, failureCodes: DEFAULT_FAILURE_EXIT_CODES, timeoutMs: DEFAULT_TIMEOUT_SECONDS * 1000 }));
}

// The project's acceptance checks (acceptance_commands): mechanical final checks, such as rendered output compared with a
// reference, that pb runs as the build's outer acceptance check at its start and its end (shared-node/edge-behaviour.mjs).
// Each keeps its command, so its run is told by it. No shell.
const ACCEPTANCE_RUNNER = "acceptance";
export function acceptancePlans(config) {
  return commandList(config, "acceptance_commands").map((argv, i) => ({ runner: ACCEPTANCE_RUNNER, command: config.acceptance_commands[i], argv, failureCodes: DEFAULT_FAILURE_EXIT_CODES, timeoutMs: DEFAULT_TIMEOUT_SECONDS * 1000 }));
}

// ---------- the tests artifact ----------

// The latest return of this attempt's own stage, so a redo cannot run a list from before it.
function latestTestsFile(dir, { name, attempt }) {
  const found = readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({ file, key: returnFileKey(file) }))
    .filter(({ key }) => key?.stage === name && key.attempt === attempt && key.role === TESTS_ROLE && key.item === null)
    .sort((a, b) => b.key.round - a.key.round);
  if (found.length === 0) throw new TestRunRefused(`no tests artifact for stage ${name || "(none)"} at attempt ${attempt}, so there is nothing to select`);
  return join(dir, found[0].file);
}

function readTests(path) {
  let artifact;
  try {
    artifact = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new TestRunRefused(`the tests artifact ${path} cannot be read`);
  }
  const tests = artifact?.tests;
  if (!Array.isArray(tests)) throw new TestRunRefused(`the tests artifact ${path} selects no tests`);
  if (artifact.pb_key !== basename(path, ".json")) throw new TestRunRefused(`the tests artifact ${path} has pb_key ${JSON.stringify(artifact.pb_key)}, so it is no return of that key`);
  return tests;
}

// A model wrote these rows: a test_file that reads as an option would change what the human's command does.
function checkRow({ test_id: id, test_file: file, test_function: name }) {
  if (typeof id !== "string" || !TEST_ID.test(id)) throw new TestRunRefused(`a row in the tests artifact has no usable test_id: ${JSON.stringify(id)}`);
  if (typeof file !== "string" || file === "") throw new TestRunRefused(`test ${id} has no test_file`);
  if (NOT_A_FILE_NAME.test(file)) throw new TestRunRefused(`test ${id} has a test_file that reads as a flag or an args file: ${file}`);
  if (isAbsolute(file) === false && !TEST_FILE.test(file)) throw new TestRunRefused(`test ${id} has a test_file that is more than a file name: ${JSON.stringify(file)}`);
  if (typeof name !== "string" || !TEST_FUNCTION.test(name)) throw new TestRunRefused(`test ${id} has a test_function that is more than a test name: ${JSON.stringify(name)}`);
}

function assertUnderTestDirectory({ test_id: id, test_file: file }, { id: runner, testDirectory }) {
  const inside = isAbsolute(file) ? file : relative(testDirectory, file);
  if (inside === "" || isOutside(inside)) throw new TestRunRefused(`test ${id} has test_file ${file}, which is outside the test_directory ${testDirectory} of runner ${runner}`);
}

// A file in the repo no runner takes; one outside the repo is the row's own mistake, refused as outside its test_directory.
function noRunnerTakes(config, file) {
  const path = posix.normalize(file);
  return !isAbsolute(path) && !isOutside(path) && path !== "." && runnerIdOfTestFile(config, path) === null;
}

// Every row of one attempt's tests artifact, each one checked, since a model wrote them. A finished test the list left out
// stands on its records, so pb puts its row back as perTest records it (as the placeholders step puts its body back); a cut
// one, and any row of a cut test case but an older test already in the tree, is off the task. Renames (tests.renamed) apply.
function testRows(config, root, stage, tests = {}) {
  const cut = (Array.isArray(tests.cut) ? tests.cut : []).map(({ id }) => id);
  const listed = readTests(latestTestsFile(join(root, ".pairingbuddy", "run", "task", "artifacts"), stage)).filter((row) => row?.existing === true || !cut.includes(row?.test_case_id));
  const off = new Set([...listed.map(({ test_id: id }) => id), ...cut]);
  const finished = Object.entries(tests.perTest ?? {}).filter(([id, entry]) => !off.has(id) && isClosedCycle(entry) && typeof entry.selector?.test_function === "string");
  const rows = applyRenames([...listed, ...finished.map(([id, { selector }]) => ({ test_id: id, ...selector }))], tests.renamed ?? {});
  if (rows.length === 0) throw new TestRunRefused(`the tests artifact of ${stage.name} attempt ${stage.attempt} selects no tests`);
  rows.forEach(checkRow);
  const taken = takenRows(config, followed(config, root, rows));
  for (const [i, row] of taken.entries()) {
    assertUnderTestDirectory(row, checkedRunner(config, row.runner_id));
    if (taken.findIndex(({ test_id: id }) => id === row.test_id) !== i) throw new TestRunRefused(`test ${row.test_id} is in the tests artifact twice`);
  }
  return taken;
}

// The one follower: pb names a test, and where it lives is the tree's fact (Progress rule 2). A row (or an existing test a
// covered record names) whose file is gone follows its test to the test file that declares it (declaresTest); one whose
// test only a file another row names declares is covered by that row. One the tree declares nowhere stays as it was.
export function followed(config, root, rows) {
  const gone = ({ test_file: file }) => !isAbsolute(file) && !existsSync(join(root, file));
  const textOf = (file) => { try { return readFileSync(join(root, file), "utf8"); } catch { return ""; } };
  const files = rows.some(gone) ? globSync("**/*", { cwd: root, exclude: (path) => [".git", ".pairingbuddy", "node_modules"].includes(basename(path)) }).filter(isTestFileOf(config)) : [];
  const moved = rows.map((row) => [row, gone(row) ? files.find((file) => declaresTest(textOf(file), row.test_function)) : undefined]).map(([row, at]) => (at === undefined ? row : { ...row, test_file: at }));
  return moved.filter((row, i) => row === rows[i] || !moved.some((other, j) => j !== i && (other === rows[j] || j < i) && other.test_file === row.test_file && other.test_function === row.test_function));
}

// Every test id pb works with (a list row, a handed failing test, an existing test a RED names) runs under the runner
// that owns its file, test-config.json's fact (runnerIdOfTestFile), whatever runner the row names. A row whose file in the
// repo no runner takes is set aside (aside, each its NoRunnerTakes), holding up only its own test, for pb to add a runner
// (cli/pb.mjs withRunners) or leave as a doubt (Progress rule 0). An unknown runner is refused as before.
export const takenRows = (config, rows) => Object.assign(rows.filter((row) => !noRunnerTakes(config, row.test_file)).map((row) => withFileRunner(config, row)), { aside: rows.filter((row) => noRunnerTakes(config, row.test_file)).map((row) => new NoRunnerTakes(row, config)) });
export function withFileRunner(config, row) {
  if (noRunnerTakes(config, row.test_file)) throw new NoRunnerTakes(row, config);
  const own = runnerIdOfTestFile(config, row.test_file);
  return own === null || !Object.hasOwn(config.runners, row.runner_id) ? row : { ...row, runner_id: own };
}

// The task's test rows, the one read of them: the stage's newest list (this attempt's, or, before this attempt's
// placeholders ran, the newest earlier attempt's), as testRows reads it. at: one attempt's list instead ({ name, attempt }).
// With no list at all, the refusal of this attempt's read stands.
export function taskTestRows(config, root, ledger, at = null) {
  const read = (stage) => testRows(config, root, stage, ledger.tests);
  if (at !== null) return read(at);
  const { name, attempt } = ledger.stage;
  const earlier = [...new Set((ledger.stages ?? []).filter((entry) => entry.name === name && entry.attempt < attempt).map((entry) => entry.attempt))].sort((a, b) => b - a);
  for (const tried of [attempt, ...earlier]) {
    try {
      return read({ name, attempt: tried });
    } catch (e) {
      if (!(e instanceof TestRunRefused)) throw e;
    }
  }
  return read(ledger.stage);
}

function runnerRows(rows) {
  const byRunner = new Map();
  for (const row of rows) byRunner.set(row.runner_id, [...(byRunner.get(row.runner_id) ?? []), row]);
  return byRunner;
}

// A runner with no template can only name files, so a file's other tests decide its run.
const selection = (runner, rows) => (runner.template === null ? [...new Set(rows.map((row) => row.test_file))] : rows.flatMap((row) => selectorWords(runner, row)));

// One plan per runner, plus every test id they cover and whether the run speaks for each test or only for its file.
// A runner whose bare words are a file and a name takes one test per run: several selectors in one argv would put a file
// in a name's slot, and the rest would go unrun.
export function selectedPlans(config, root, ledger) {
  const rows = taskTestRows(config, root, ledger);
  if (rows.aside.length > 0) throw rows.aside[0];
  const runners = [...runnerRows(rows)].map(([id, own]) => ({ runner: checkedRunner(config, id), own }));
  const plans = runners.flatMap(({ runner, own }) => (runner.template !== null && runner.filesForm !== "list" ? own.map((row) => planFor(runner, selection(runner, [row]))) : [planFor(runner, selection(runner, own))]));
  const attribution = runners.every(({ runner }) => runner.template !== null) ? "test" : "file";
  return { plans, testIds: rows.map((row) => row.test_id), attribution };
}

export const hasSelector = (config, { runner_id: id }) => checkedRunner(config, id).template !== null;

export const runnersWithoutSelector = (config) => Object.keys(config.runners).filter((id) => checkedRunner(config, id).template === null);

// The selector_template to add, by what the runner's command runs, or null when the command is not one pb knows.
const SELECTOR_EXAMPLES = [
  [/\bpytest\b/, ["{test_file}::{test_function}"]],
  [/\bmod-test-one\.mjs\b/, ["{test_file}", "{test_function}"]],
  [/\bnode\b.*--test\b/, ["--test-name-pattern=^{test_function}$", "{test_file}"]],
];

export const exampleFor = (command) => SELECTOR_EXAMPLES.find(([pattern]) => pattern.test(String(command ?? "")))?.[1] ?? null;

function selectorLine(id, { command }) {
  const example = exampleFor(command);
  const what = example === null ? "a list of the words that run one test, naming {test_function} and, if it needs it, {test_file}" : JSON.stringify(example).replaceAll(",", ", ");
  return `runner ${id}: "selector_template": ${what}`;
}

// What a human adds to test-config.json so every runner can run one test on its own, in plain words, or null when each
// already can. RED and GREEN need it, so a bug fix or a feature cannot be built without it.
// Only runners pb cannot work out a selector for are named: pb writes the others itself (cli/pb.mjs withSelectors).
export function selectorAdvice(config) {
  const missing = runnersWithoutSelector(config).filter((id) => exampleFor(config.runners[id].command) === null);
  if (missing.length === 0) return null;
  const [noun, verb] = missing.length === 1 ? ["runner", "has"] : ["runners", "have"];
  const lines = missing.map((id) => selectorLine(id, config.runners[id]));
  return `${noun} ${missing.join(", ")} ${verb} no selector_template, so pb cannot run one test on its own, and RED and GREEN need that. Add to .pairingbuddy/test-config.json: ${lines.join("; ")}`;
}

// The seconds one test of the row's runner may take on its own (max_test_seconds).
export const maxTestSecondsOf = (config, { runner_id: id }) => checkedRunner(config, id).maxTestSeconds;

export const testDirectoryOf = (config, { runner_id: id }) => checkedRunner(config, id).testDirectory;

// What RED and GREEN run: this test and no other, or a refusal, since a run of its file says nothing about it.
export function testPlan(config, row) {
  const runner = checkedRunner(config, row.runner_id);
  if (runner.template === null) throw new TestRunRefused(`runner ${runner.id} has no selector_template in test-config.json, so a run cannot speak for test ${row.test_id} alone. Stop here and tell the human, who owns that file`);
  return planFor(runner, selectorWords(runner, row));
}

// ---------- the closed tests as one batch ----------

const isFlag = (word) => word.startsWith("-");
const unique = (words) => [...new Set(words)];

// The words that select every row in one run, or null when the runner cannot be trusted to run them all that way. Only
// a runner that takes a list (files_form) can: when every word of its selector stands alone (pytest's file::name), the
// rows' words follow each other; node --test reads its options only before its files, so each name pattern goes first
// and each file once. A flag that takes the next word (-k name) may keep only its last value, so it runs test by test.
function batchWords(runner, rows) {
  if (runner.template === null || runner.filesForm !== "list" || rows.length < 2) return null;
  const words = rows.flatMap((row) => selectorWords(runner, row));
  if (!words.some(isFlag)) return unique(words);
  if (!takesFiles(runner) || !words.filter(isFlag).every((word) => word.includes("="))) return null;
  return [...unique(words.filter(isFlag)), ...unique(words.filter((word) => !isFlag(word)))];
}

// The closed tests' runs, one group per runner in the order its first row came: { rows, plans, batch }. plans holds each
// row's own run, as RED and GREEN run it; batch, when the runner takes a list, runs them all in one process, and the rows'
// own runs are only the fallback that names which test failed.
export function closedCheckGroups(config, rows) {
  return [...runnerRows(rows)].map(([id, own]) => {
    const runner = checkedRunner(config, id);
    const words = batchWords(runner, own);
    return { rows: own, plans: own.map((row) => testPlan(config, row)), batch: words === null ? null : planFor(runner, words) };
  });
}

// Whether a batch run speaks for every row it selected: it started, passed within its limit, and ran each test (node
// --test passes a pattern that matched nothing; a runner can pass saying it ran no test). Anything else runs the rows one
// by one, so a failure is named by its test and a batch never passes a test it did not run.
export const batchSpeaksForAll = (plan, run, rows) =>
  typeof run.cannotRun !== "string" && run.exitCode === 0 && run.timedOut !== true && ranFewer(run.excerpt, rows.length) !== true && rows.every((row) => ranNoTest(plan, run, row) === null);

// ---------- running ----------

// Keeps only the end of the output, since that is where a test runner reports, and the memory this takes is bounded.
function outputTail() {
  let kept = Buffer.alloc(0);
  let truncated = false;
  return {
    add(chunk) {
      const joined = Buffer.concat([kept, chunk]);
      truncated ||= joined.length > EXCERPT_BYTES;
      kept = joined.subarray(-EXCERPT_BYTES);
    },
    // A replacement character is three bytes, so bytes that are not text could otherwise triple past the bound.
    text: () => kept.toString("utf8").replaceAll("�", "?"),
    truncated: () => truncated,
  };
}

// The lines that name a failing test, read from the whole output (not only the tail), so a later run can be told apart
// from the baseline by which tests fail, not only by its exit code. Runner spellings: vitest and jest (FAIL, ×, ●), pytest
// (FAILED, ERROR), node --test (✖, not ok), go (--- FAIL), bun and claude plugin test ((fail)). Durations and pytest's message are dropped, as they change
// from run to run. Bounded, like the excerpt.
const MAX_FAILURE_LINES = 500;
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const FAILURE_LINE = /^(?:FAIL|FAILED|ERROR|×|✗|✖|●|not ok \d+ -|--- FAIL:|\(fail\))\s+\S/;
// A reporter's heading over the failures it lists again, not a failure of its own (node's spec reporter).
const SUMMARY_LINE = /^✖ failing tests:$/;
const NODE_FAILURE = /^(?:✖|not ok \d+ -)\s/;
const normalFailure = (line) =>
  line
    .replace(/^(FAILED|ERROR)(\s+\S+::\S+?)\s+-\s.*$/, "$1$2")
    .replace(/\s*\(\d+(?:\.\d+)?\s*m?s\)\s*$/, "")
    .replace(/\s+\d+(?:\.\d+)?\s*m?s\s*$/, "")
    .replace(/\s*\[\d+(?:\.\d+)?\s*m?s\]\s*$/, "")
    .trim();

// pytest's "E" lines hold what a failing test printed: a suite wrapper's report of the runner it ran (node --test).
const PYTEST_E_LINE = /^E\s+/;
// pytest's heading over one failing test's report ("____ test_name ____"): the test whose "E" lines follow. The one whose
// lines named inner failures is a wrapper (wrappers), which those inner tests stand for.
const PYTEST_SECTION = /^_{3,} (.+?) _{3,}$/;

export function failureScanner() {
  const found = new Set();
  const nested = new Set();
  // The diagnostics the output names (failure-signature.mjs diagnosticOf): the reported errors of a check that names no test.
  const diagnostics = new Set();
  const wrappers = new Set();
  let section = null;
  let partial = "";
  // node --test prints a subtest's failure, then its describe's, less indented: the describe is no failing test of its own,
  // here or where the reporter lists it again, flat, under "failing tests".
  const indents = { found: 0, nested: 0 };
  const parents = new Set();
  const isParent = (stream, text) => {
    if (!NODE_FAILURE.test(text.trim())) return false;
    const indent = text.length - text.trimStart().length;
    if (indent < indents[stream]) parents.add(normalFailure(text));
    indents[stream] = indent;
    return parents.has(normalFailure(text));
  };
  const take = (line) => {
    const raw = line.replace(ANSI, "").trimEnd();
    const clean = raw.trim();
    const diagnostic = diagnostics.size < MAX_FAILURE_LINES ? diagnosticOf(clean) : null;
    if (diagnostic !== null) diagnostics.add(diagnostic);
    const heading = PYTEST_SECTION.exec(clean);
    if (heading !== null) {
      section = heading[1];
      return;
    }
    if (PYTEST_E_LINE.test(clean)) {
      const inner = clean.replace(/^E/, "");
      if (nested.size < MAX_FAILURE_LINES && FAILURE_LINE.test(inner.trim()) && !SUMMARY_LINE.test(inner.trim()) && !isParent("nested", inner)) {
        nested.add(normalFailure(inner));
        if (section !== null) wrappers.add(section);
      }
      return;
    }
    if (found.size < MAX_FAILURE_LINES && FAILURE_LINE.test(clean) && !SUMMARY_LINE.test(clean) && !isParent("found", raw)) found.add(normalFailure(clean));
  };
  return {
    add(chunk) {
      const lines = (partial + chunk.toString("utf8")).split(/\r?\n/);
      partial = lines.pop();
      lines.forEach(take);
    },
    lines() {
      if (partial !== "") take(partial);
      partial = "";
      return [...found];
    },
    nested: () => [...nested],
    wrappers: () => [...wrappers],
    diagnostics: () => [...diagnostics],
  };
}

// A group that is gone (ESRCH), or that macOS will not signal because its leader is already gone (EPERM), has nothing
// left to stop: neither may crash the signal handler that stops it, or the job's result is lost. Every stop of a run takes
// its whole tree (shared-node/process-tree.mjs), children that set up a group of their own included, and every process
// that carries the run's token.
export const killGroup = (pid, kill = process.kill.bind(process), token = undefined) => stopTree(pid, { kill, token });

function forwardSignals(pid, token) {
  const handlers = FORWARDED_SIGNALS.map((signal) => [signal, () => {
    killGroup(pid, undefined, token);
    process.exit(128 + constants.signals[signal]);
  }]);
  for (const [signal, handler] of handlers) process.once(signal, handler);
  return () => {
    for (const [signal, handler] of handlers) process.off(signal, handler);
  };
}

// sharedLimitMs, sharedRuns: set by runPlans when the run's limit is what is left of one its runner's runs share.
export function runPlan({ runner, argv, timeoutMs: limit, env: planEnv, sharedLimitMs, sharedRuns }, cwd) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    // The suite runs as it would at a prompt, under pb's compose project (setupEnv): none of pb's own settings reach it
    // (shared-node/child-env.mjs). A full run adds the runner's full_env, which can never set one of pb's own either.
    // Every process the run starts carries its token (shared-node/process-tree.mjs), so a stop finds one whose parent
    // exited and whose group is its own.
    const token = randomUUID();
    const env = { ...projectEnv(setupEnv(cwd, { setup_env: planEnv }, process.env)), [RUN_TOKEN_ENV]: runTokenEnv(process.env, token) };
    const child = spawn(argv[0], argv.slice(1), { cwd, env, shell: false, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const tail = outputTail();
    const scanner = failureScanner();
    let timedOut = false;
    let drain;
    let stopForwarding = () => {};
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", tail.add);
      stream.on("data", scanner.add);
    }
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid, undefined, token);
    }, limit);
    // Nothing the run started outlives it: what is left when it ends (a detached child of a parent that exited) is stopped.
    let finished = false;
    const finish = (exitCode, signal) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(drain);
      stopForwarding();
      killGroup(child.pid, undefined, token);
      child.stdout.destroy();
      child.stderr.destroy();
      const failures = exitCode === 0 && !timedOut ? [] : scanner.lines();
      const nested = failures.length === 0 ? [] : scanner.nested();
      const wrappers = nested.length === 0 ? [] : scanner.wrappers();
      const errors = exitCode === 0 && !timedOut ? [] : scanner.diagnostics();
      resolve({ runner, argv, exitCode, signal, timedOut, limitSeconds: (sharedLimitMs ?? limit) / 1000, ...(sharedRuns === undefined ? {} : { sharedRuns }), durationMs: Date.now() - started, excerpt: tail.text(), excerptTruncated: tail.truncated(), ...(failures.length > 0 ? { failures } : {}), ...(nested.length > 0 ? { nested } : {}), ...(wrappers.length > 0 ? { wrappers } : {}), ...(errors.length > 0 ? { errors } : {}) });
    };
    child.once("spawn", () => {
      stopForwarding = forwardSignals(child.pid, token);
    });
    child.once("error", (e) => {
      clearTimeout(timer);
      reject(new TestRunRefused(`cannot run ${argv[0]}: ${e.code ?? e.message}`));
    });
    child.once("exit", (exitCode, signal) => {
      clearTimeout(timer);
      child.once("close", () => finish(exitCode, signal));
      drain = setTimeout(() => finish(exitCode, signal), DRAIN_MS);
    });
  });
}

// One pass over a list of plans, in order. A runner's runs in the pass share its limit (timeout_seconds), as a whole run
// of it would: a runner that runs its files or its tests one at a time once gave each its own, so a pass could run files
// x 900s. Each run gets what the runs before it left; one with nothing left is not started, and reads as a run stopped at
// its limit. A runner's single run, and each lint command, keeps the limit of its own. run: runPlan, or a caller's
// wrapper of it.
export async function runPlans(plans, cwd, run = runPlan, pass = passBudget(plans, cwd, run)) {
  const runs = [];
  for (const plan of plans) runs.push(await pass.first(plan));
  return runs;
}

// The limit a pass's runs share, per runner. first: a run of the pass's own plans (runPlans). again: one more run of a
// runner in the same pass (a failing check's rerun, a test's own file when its run alone cannot be read): it draws from
// what the pass left of its runner's limit, even after a single run, so a pass never runs past timeout_seconds per
// runner. Lint commands keep a limit each. again's run: the caller's when it runs this one another way.
export function passBudget(plans, cwd, run = runPlan) {
  const shareKey = (plan) => (plan.runner === LINT_RUNNER ? null : plan.runner);
  const counts = new Map();
  for (const plan of plans) counts.set(shareKey(plan), (counts.get(shareKey(plan)) ?? 0) + 1);
  const left = new Map();
  const shared = async (plan, sharedRuns, runIt) => {
    const key = shareKey(plan);
    const remaining = left.get(key) ?? plan.timeoutMs;
    if (remaining <= 0) return { runner: plan.runner, argv: plan.argv, exitCode: null, signal: null, timedOut: true, notStarted: true, limitSeconds: plan.timeoutMs / 1000, sharedRuns, durationMs: 0, excerpt: "", excerptTruncated: false };
    const done = await runIt({ ...plan, timeoutMs: remaining, sharedLimitMs: plan.timeoutMs, sharedRuns }, cwd);
    left.set(key, remaining - (done.durationMs ?? 0));
    return done;
  };
  return {
    async first(plan) {
      const key = shareKey(plan);
      if (key === null) return run(plan, cwd);
      if (counts.get(key) >= 2) return shared(plan, counts.get(key), run);
      const done = await run(plan, cwd);
      left.set(key, plan.timeoutMs - (done.durationMs ?? 0));
      return done;
    },
    async again(plan, runIt = run) {
      const key = shareKey(plan);
      if (key === null) return runIt(plan, cwd);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return shared(plan, counts.get(key), runIt);
    },
  };
}

// A pass of many tests (the full suite, a build step's check of the tests outside its own) believes a failing check only
// once it fails again on the same tree: each failing run whose failure would count (counts) runs once more, from what the
// pass left of its runner's limit, and settles as flaky.mjs says. A runner that could not start is not run again.
export async function settledRuns(plans, cwd, run = runPlan, counts = () => true) {
  const pass = passBudget(plans, cwd, run);
  const runs = await runPlans(plans, cwd, run, pass);
  for (const [i, done] of runs.entries()) {
    if (typeof done.cannotRun === "string") continue;
    if (runsAgain(done) && counts(done)) runs[i] = settleFlaky(done, await pass.again(plans[i]));
  }
  return runs;
}

// What counts for one test at each step. RED needs a configured failure code: 5 is pytest's "no tests", and a timeout
// has no code at all.
const STEP_PASSES = {
  red: ({ failureCodes: codes }, { exitCode }) => codes.includes(exitCode),
  green: (_plan, { exitCode }) => exitCode === 0,
};

export const meetsStep = (step, plan, run) => STEP_PASSES[step](plan, run);

// What the ledger keeps of one test's run at one step.
export const cycleRun = ({ exitCode, timedOut, excerpt }, passed) => ({ passed, exitCodes: [exitCode], timedOut, excerpt: excerpt.slice(-CYCLE_EXCERPT_CHARS) });

// RED needs every run to fail with a configured code: 5 is pytest's "no tests", and a timeout has no code at all.
// A test runner that exits 0 saying it ran no test passed nothing (ranNone): the record is not green, whatever the exit.
export function runRecord(plans, runs, { name, attempt }) {
  const read = runs.map((run) => (ranNothing(run) ? { ...run, ranNone: true } : run));
  return {
    stage: name,
    attempt,
    passed: read.every(({ exitCode, ranNone }) => exitCode === 0 && ranNone !== true),
    red: read.every(({ exitCode }, i) => plans[i].failureCodes.includes(exitCode)),
    runs: read,
  };
}

// A test runner's run (never a lint or acceptance check, which run no tests) that exited 0 and says it ran none.
function ranNothing({ runner, exitCode, excerpt }) {
  if (runner === LINT_RUNNER || runner === ACCEPTANCE_RUNNER || exitCode !== 0) return false;
  const text = String(excerpt ?? "");
  const counts = ranCounts(text);
  return counts === null ? NO_TEST_RAN.some((pattern) => pattern.test(text)) : counts.passed + counts.failed === 0;
}

// A failing run's tail in a refusal: long enough to hold the assertion past a runner's closing summary.
const FAILED_RUN_TAIL = 1500;
const FAILING_KEPT = 20;

// What a kept record of a run holds of its limit, so timedOutText tells it again as it was: the limit, and whether its
// runner's runs in the pass shared it (runPlans) and this one never started.
export const limitOf = ({ limitSeconds, sharedRuns, notStarted }) => ({ ...(limitSeconds === undefined ? {} : { limitSeconds }), ...(sharedRuns === undefined ? {} : { sharedRuns }), ...(notStarted === true ? { notStarted: true } : {}) });

// Each failing run of a record as a unit record keeps it: the runner, its exit, whether pb stopped it at its limit, the
// tests it named failing and the tail of its output.
export const failingRuns = (runs) => runs
  .filter((run) => run.exitCode !== 0 || run.timedOut || run.ranNone === true)
  .map((run) => ({ runner: run.runner, exitCode: run.exitCode ?? null, timedOut: run.timedOut === true, ...limitOf(run), durationMs: run.durationMs ?? null, failures: (run.failures ?? []).slice(0, FAILING_KEPT), ...nestedOf(run), excerpt: String(run.excerpt ?? "").slice(-FAILED_RUN_TAIL) }));

// A wrapping runner's inner failures and the tests they ran under (failureScanner), kept with a failing run's summary so
// whoever is handed it names the inner tests by id, not only the wrapper.
export const nestedOf = (run) => ({ ...((run?.nested ?? []).length > 0 ? { nested: run.nested.slice(0, FAILING_KEPT) } : {}), ...((run?.wrappers ?? []).length > 0 ? { wrappers: run.wrappers } : {}) });

// pytest exits 5 when it collected no test: a selector or a path that names nothing, not a failing test.
const PYTEST_NO_TESTS = 5;
const isPytestArgv = (argv = []) => argv.some((word) => basename(word) === "pytest" || word === "pytest");
export const collectedNoTest = ({ argv, exitCode }) => exitCode === PYTEST_NO_TESTS && isPytestArgv(argv);

function howItFailed(run) {
  if (run.timedOut) return timedOutText(run);
  if (run.ranNone === true) return "exited 0 but ran no test, which is no pass";
  if (collectedNoTest(run)) return `collected no test (pytest exit code ${PYTEST_NO_TESTS})`;
  return `failed with exit code ${run.exitCode}`;
}

// A run stopped at its limit, in the words every report of it uses: the limit pb set, and how long it ran.
// A run whose limit its runner's runs in one pass shared (runPlans) says so, and one it did not start says that.
export function timedOutText({ limitSeconds, durationMs, sharedRuns, notStarted }) {
  const limit = `${limitSeconds ?? "?"}s limit (timeout_seconds)`;
  if (notStarted === true) return `timed out: pb did not start it: the ${sharedRuns} runs of its runner in this pass share its ${limit}, and the runs before it used it up`;
  const shared = sharedRuns === undefined ? "" : `, shared by the ${sharedRuns} runs of its runner in this pass,`;
  return `timed out: pb stopped it at its ${limit}${shared} after ${Math.round((durationMs ?? 0) / 1000)}s`;
}

const runName = ({ runner, argv = [] }) => (runner === LINT_RUNNER ? `lint check \`${argv.join(" ")}\`` : `runner ${runner}`);

// Each failing run by name, how it failed and its output, so whoever reads the refusal (the next agent's try, the human)
// knows what broke and why. rows: the tests the runs selected, in the same order, to name each by its test; else each
// run is named by its runner.
export function failedRunsText(runs, rows = null) {
  return runs
    .map((run, i) => ({ run, row: rows?.[i] }))
    .filter(({ run }) => run.exitCode !== 0 || run.timedOut || run.ranNone === true)
    .map(({ run, row }) => `${row ? `test ${row.test_id} (${row.test_function} in ${row.test_file})` : runName(run)} ${howItFailed(run)}. Its output:\n${String(run.excerpt ?? "").slice(-FAILED_RUN_TAIL)}`)
    .join("\n\n");
}

// ---------- a selected run that ran no test ----------

const isNodeTestArgv = (argv) => basename(argv[0] ?? "") === "node" && argv.includes("--test");

// Why a selected run ran no test, or null when it did or the output cannot tell. A test its runner names as skipped did
// not run, whatever the exit code: a skipped test is neither passing nor covering. node --test exits 0 when
// --test-name-pattern matches nothing, counting the file itself as one passing test, so the test must be named as passing
// (spec "✔ name" or TAP "ok N - name"; any case of a templated name). pytest's no-test exit 5 is no pass already, and the
// mod helper exits 1 itself. Any other runner that says it ran no test passes nothing either: "0 tests ran", or a summary
// where nothing passed or failed (every selected test skipped, as vitest and jest report a -t that matched none), is no
// pass (shared-node/ran-tests.mjs).
export function ranNoTest({ argv }, { exitCode, excerpt }, { test_function: name }) {
  const text = String(excerpt ?? "");
  const notRun = selectionNotRun(text, name);
  const skipped = notRun !== null && (skippedIn(text, name) || (ranCounts(text)?.skipped ?? 0) > 0) ? notRun : null;
  if (exitCode !== 0) return skipped;
  if (!isNodeTestArgv(argv)) {
    const said = NO_TEST_RAN.find((pattern) => pattern.test(text));
    return said === undefined ? notRun : `its runner passed saying it ran no test ("${said.exec(text)[0].trim()}"), so ${name} did not run`;
  }
  const passed = new RegExp(`^\\s*(?:✔|ok \\d+ -) ${namePattern(name)}(?:\\s\\(|\\s*$)`, "m");
  if (passed.test(text)) return null;
  return skippedIn(text, name) ? notRun : `its selector matched none: node --test passed without running ${name}`;
}

// How runners say a run ran no test while exiting 0.
const NO_TEST_RAN = [/^\s*ℹ tests 0\b/m, /\bno tests? (?:ran|found|to run|were found)\b/i, /\bno test files(?: found)?\b/i, /\bTests:\s+0 total\b/, /\bRan 0 tests?\b/, /^\s*0 tests?(?: passed)?\s*$/m];

// ---------- a test that fails for the wrong reason ----------

// Whether a failing run speaks for the test: the runner names it as failing, or names it in its output while it exits
// with a failure code. A run that fails without naming it (a file that does not load, a syntax error, a call the runner
// does not take) fails for some other reason than the test's assertion.
export function namesTest({ failures = [], excerpt }, { test_function: name }) {
  if (failures.some((line) => namesIn(line, name))) return true;
  return namesIn(excerpt, name);
}

