// Whether a test runner's output names its tests: the one thing that lets pb tell a RED that fails on its assertion from
// one that fails for another reason (a file that does not load, a call the runner does not take). A runner that names
// nothing, failing or not, makes every such RED look the same, so pb checks it once per test-config and runner, keeps
// the answer, and proposes a reporter that names tests when it knows the runner.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const FILE = "runner-names.json";
const keyOf = (configHash, runner) => `${configHash}:${runner}`;
const pathOf = (root) => join(root, ".pairingbuddy", "run", FILE);

function readAll(root) {
  try {
    return existsSync(pathOf(root)) ? JSON.parse(readFileSync(pathOf(root), "utf8")) : {};
  } catch {
    return {};
  }
}

// true (names its tests), false (checked, names none), or null (not checked under this config yet).
export function runnerNames(root, configHash, runner) {
  const kept = readAll(root)[keyOf(configHash, runner)];
  return typeof kept?.names === "boolean" ? kept.names : null;
}

export function keepRunnerNames(root, configHash, runner, names, how) {
  const all = readAll(root);
  if (all[keyOf(configHash, runner)]?.names === names) return;
  all[keyOf(configHash, runner)] = { names, how, at: new Date().toISOString() };
  try {
    writeFileSync(pathOf(root), `${JSON.stringify(all, null, 2)}\n`);
  } catch {
    // Keeping the answer never fails a verb: pb asks again next time.
  }
}

// A failing run whose runner listed failing tests (or a test file as one, as node --test does for a file that does not
// load) names its tests. A failing run that lists none does not. A passing run says nothing either way.
export function runNamesTests(run) {
  const failed = run.exitCode !== 0 || run.timedOut === true;
  if ((run.failures ?? []).length > 0) return true;
  return failed && typeof run.cannotRun !== "string" && !run.timedOut ? false : null;
}

// The run_args that make a known runner name its failing tests, or null when pb does not know the runner.
const REPORTERS = [
  { is: (argv) => argv.some((word) => basename(word) === "pytest" || word === "pytest"), args: ["-rfE"], has: (args) => args.some((arg) => /^-r[a-zA-Z]*[fEaA]/.test(arg)) },
  { is: (argv) => basename(argv[0] ?? "") === "node" && argv.includes("--test"), args: ["--test-reporter=spec"], has: (args) => args.some((arg) => arg.startsWith("--test-reporter")) },
  { is: (argv) => argv.some((word) => basename(word) === "jest"), args: ["--verbose"], has: (args) => args.includes("--verbose") },
  { is: (argv) => argv.some((word) => basename(word) === "vitest"), args: ["--reporter=verbose"], has: (args) => args.some((arg) => arg.startsWith("--reporter")) },
];

export function namingRunArgs(argv, runArgs = []) {
  const known = REPORTERS.find(({ is }) => is(argv));
  if (known === undefined || known.has(runArgs)) return null;
  return [...runArgs, ...known.args];
}
