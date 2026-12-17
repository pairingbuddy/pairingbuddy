// Shared helpers for the tests of scripts/solo-buddy.sh: reading the script source, cutting a shell function out
// of it, and running a bash snippet that loads one function from the real script.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../helpers/run-hook.mjs";
import { splitLines } from "../helpers/sandbox.mjs";

export const SCRIPT_PATH = join(REPO_ROOT, "scripts", "solo-buddy.sh");
const BASH_TIMEOUT_MS = 10_000;

export const scriptContent = () => readFileSync(SCRIPT_PATH, "utf8");

// The text as a single-quoted shell word.
export const shq = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;

// The body of a named shell function: from the first line holding `name()` to the next line that is only `}`.
// An empty string when the function is not found.
export function extractShellFunction(content, functionName) {
  const functionLines = [];
  let inFunction = false;
  for (const line of splitLines(content)) {
    if (line.includes(`${functionName}()`)) inFunction = true;
    if (inFunction) {
      functionLines.push(line);
      if (line.trim() === "}" && functionLines.length > 1) break;
    }
  }
  return functionLines.join("\n");
}

// The lines outside every function definition, each with its index in the whole script. A function runs from a
// line matching headerPattern to the next line that is only `}`.
export function mainBodyLines(content, headerPattern = /^\w+\(\)\s*\{/) {
  const body = [];
  let inFunction = false;
  splitLines(content).forEach((line, index) => {
    const stripped = line.trim();
    if (headerPattern.test(stripped)) {
      inFunction = true;
      return;
    }
    if (inFunction && stripped === "}") {
      inFunction = false;
      return;
    }
    if (!inFunction) body.push({ index, line });
  });
  return body;
}

// The main body as text, with the looser function-header pattern: any line like `name(...) {`.
export function extractMainBody(content) {
  return mainBodyLines(content, /^\w.*\(\)\s*\{/)
    .map(({ line }) => line)
    .join("\n");
}

// The index of the last main-body line that matches, or null.
export function lastMainBodyIndex(content, matches, headerPattern) {
  let found = null;
  for (const { index, line } of mainBodyLines(content, headerPattern)) {
    if (matches(line)) found = index;
  }
  return found;
}

// A call of the named function: the word on a line that is not its definition.
export const callsFunction = (name) => (line) => new RegExp(`\\b${name}\\b`).test(line) && !line.includes(`${name}()`);

// A bash snippet that loads the named function from the real script into the shell.
export function loadFunction(name) {
  return String.raw`
if grep -q '${name}()' ${shq(SCRIPT_PATH)} 2>/dev/null; then
    eval "$(awk '/^${name}\(\)[ \t]*\{/,/^\}/' ${shq(SCRIPT_PATH)})"
fi`;
}

// Runs a bash snippet in cwd and returns { status, stdout, stderr }.
export function runBash(code, cwd) {
  const result = spawnSync("bash", ["-c", code], { encoding: "utf8", cwd, timeout: BASH_TIMEOUT_MS });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// Runs the bash file at path in cwd and returns { status, stdout, stderr }.
export function runBashFile(path, cwd) {
  const result = spawnSync("bash", [path], { encoding: "utf8", cwd, timeout: BASH_TIMEOUT_MS });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
