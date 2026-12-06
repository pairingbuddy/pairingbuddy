#!/usr/bin/env node
// A test command for a Claude Code mod, for .pairingbuddy/test-config.json. `claude plugin test .` has no name filter, so
// this runs the whole suite and speaks for one test: `node mod-test-one.mjs <test_file> <test_function>` exits 0 when every
// row of that name in that file passed (a parametrized test's cases are `<name>: <case>`), and 1 when one failed or none
// was found. With no arguments, or a file alone, it is the whole suite, with the suite's own exit code. A call it does not
// take (a second file where the name goes, more words) or a claude it cannot start exits 2: no test failed.
import { spawnSync } from "node:child_process";
import { OUTPUT_MAX_BUFFER } from "../shared-node/output-buffer.mjs";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { normalize } from "node:path";

const FILE_HEAD = /^(\S.*\.test\.[cm]?[jt]sx?):$/;
const FILE_NAME = /\.test\.[cm]?[jt]sx?$/;
const ROW = /^\((pass|fail|skip|todo)\) (.+?)(?: \[[\d.]+m?s\])?$/;

// The rows of the suite's output that belong to the named test in the named file.
export function rowsFor(output, file, name) {
  const wanted = normalize(file);
  const rows = [];
  let inFile = false;
  for (const line of output.split("\n")) {
    const head = FILE_HEAD.exec(line);
    if (head) {
      inFile = normalize(head[1]) === wanted;
      continue;
    }
    const row = inFile ? ROW.exec(line) : null;
    if (row && (row[2] === name || row[2].startsWith(`${name}: `))) rows.push({ status: row[1], line });
  }
  return rows;
}

// claude plugin test leaves a Vite cache in node_modules/.vite, untracked, which makes the tree dirty for pb unit open. A
// cache this run made goes again, and so does a node_modules it made that holds nothing else; one there before stays.
function runSuite() {
  const hadModules = existsSync("node_modules");
  const hadCache = existsSync("node_modules/.vite");
  const run = spawnSync("claude", ["plugin", "test", "."], { encoding: "utf8", maxBuffer: OUTPUT_MAX_BUFFER });
  if (!hadCache) rmSync("node_modules/.vite", { recursive: true, force: true });
  if (!hadModules && existsSync("node_modules") && readdirSync("node_modules").length === 0) rmSync("node_modules", { recursive: true, force: true });
  return run;
}

// Not a failing test: a call this helper does not take, or a suite it cannot start. Outside the failure codes ([1]), so
// pb tells it apart from a red test.
const USAGE = 2;

function main(args) {
  const [file, name] = args;
  if (args.length > 2 || (name !== undefined && FILE_NAME.test(name))) {
    process.stderr.write(`mod-test-one: usage: mod-test-one.mjs [<test_file> [<test_function>]]; got ${args.length} words${name !== undefined && FILE_NAME.test(name) ? `, and ${JSON.stringify(name)} is a test file, not a test name` : ""}\n`);
    return USAGE;
  }
  const run = runSuite();
  if (run.error) {
    process.stderr.write(`mod-test-one: cannot run claude: ${run.error.code ?? run.error.message}\n`);
    return USAGE;
  }
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  if (file === undefined || name === undefined) {
    process.stdout.write(output);
    return run.status ?? 1;
  }
  const rows = rowsFor(output, file, name);
  if (rows.length === 0) {
    process.stdout.write(`${output}\nmod-test-one: no test named ${JSON.stringify(name)} in ${file}\n`);
    return 1;
  }
  const passed = rows.every(({ status }) => status === "pass");
  const lines = rows.map(({ line }) => line).join("\n");
  process.stdout.write(passed ? `${lines}\n` : `${output}\n${lines}\n`);
  return passed ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
