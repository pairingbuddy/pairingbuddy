// Guarantee 3 with a slow tier (human, 2026-12-13): a task ends only on a green full suite, slow tier included. pb runs a
// smaller suite at each step's commit (fullSuitePlans tier "step", without each runner's full_env); this file fails if
// that smaller suite could ever stand where task end or publish look for the full one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const SOURCE_DIRS = ["cli", "shared-node", "hooks", "workflows-src", "mod"];

function sourceFiles() {
  return SOURCE_DIRS.flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(mjs|js|ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name))
    .map((entry) => relative(ROOT, join(entry.parentPath ?? entry.path, entry.name))));
}

// The argument words of the call that opens at `open` (the index of its "("), split at top-level commas.
function callArgs(text, open) {
  const args = [];
  let depth = 0;
  let word = "";
  for (let i = open + 1; i < text.length; i += 1) {
    const c = text[i];
    if ("([{".includes(c)) depth += 1;
    if (")]}".includes(c)) {
      if (depth === 0) return [...args, word.trim()].filter((one) => one !== "");
      depth -= 1;
    }
    if (c === "," && depth === 0) {
      args.push(word.trim());
      word = "";
    } else word += c;
  }
  throw new Error("unclosed call");
}

// Each fullSuitePlans call with its arguments and the function it sits in: the nearest `function <name>(` above it.
function suiteCalls() {
  return sourceFiles().flatMap((file) => {
    const text = readFileSync(join(ROOT, file), "utf8");
    return [...text.matchAll(/fullSuitePlans\(/g)].filter((m) => !text.slice(0, m.index).endsWith("export function ")).map((m) => {
      const owner = [...text.slice(0, m.index).matchAll(/function\s+(\w+)\s*\(/g)].pop()?.[1] ?? null;
      return { file, owner, args: callArgs(text, m.index + "fullSuitePlans".length) };
    });
  });
}

const tierOf = ({ args }) => args[2] ?? '"full"';

function bodyOf(file, name) {
  const text = readFileSync(join(ROOT, file), "utf8");
  const start = text.search(new RegExp(`function ${name}\\s*\\(`));
  assert.notEqual(start, -1, `${file} defines ${name}`);
  return text.slice(start, text.indexOf("\n}\n", start));
}

// A step's commit check runs the step tier only where it runs the whole suite at all: config's check, and a narrow step
// pb cannot narrow (narrowPlans' fallback, human 2026-12-17).
const STEP_TIER_CALLERS = ["cli/pb.mjs:requirePassingTests", "shared-node/test-run.mjs:narrowPlans"];

test("only the commit check of a step runs the step tier", () => {
  const step = suiteCalls().filter((call) => tierOf(call) !== '"full"');

  assert.deepEqual(step.map(({ file, owner }) => `${file}:${owner}`).sort(), STEP_TIER_CALLERS);
});

test("every other whole-suite run is the full tier, named or by default", () => {
  const calls = suiteCalls();
  const full = calls.filter((call) => tierOf(call) === '"full"');

  assert.equal(full.length, calls.length - STEP_TIER_CALLERS.length,`each run but the step's commit check is full: ${JSON.stringify(calls)}`);
  // Each runs it through fullSuiteFresh, which rebuilds stale generated outputs first.
  assert.ok(full.some((call) => call.owner === "fullSuiteFresh"), "fullSuiteFresh runs the full tier");
  for (const owner of ["testPlans", "fullSuiteNow", "rebaseSuiteOf"]) assert.match(bodyOf("cli/pb.mjs", owner), /fullSuiteFresh\(/, `${owner} runs the full tier`);
});

test("the step tier's record is tests.checkpoint, never tests.full or the baseline", () => {
  const body = bodyOf("cli/pb.mjs", "requirePassingTests");

  assert.match(body, /tests:\s*\{\s*\.\.\.ledger\.tests,\s*checkpoint:\s*record\s*\}/);
  assert.doesNotMatch(body, /\bfull\s*:|\bbaseline\s*:/);
});

test("task end and publish judge the suite by tests.full alone", () => {
  for (const name of ["taskEnd", "assertGreenRunStands", "publish", "executePublish"]) {
    assert.doesNotMatch(bodyOf("cli/pb.mjs", name), /\.checkpoint\b/, `${name} never reads the step suite's verdict`);
  }
  for (const name of ["runOpenProblem", "publishProblem", "taskEndProblem"]) {
    assert.doesNotMatch(bodyOf("shared-node/preconditions.mjs", name), /\.checkpoint\b/, `${name} never reads the step suite's verdict`);
  }
  assert.match(bodyOf("cli/pb.mjs", "taskEnd"), /assertGreenRunStands\(/);
  assert.match(bodyOf("cli/pb.mjs", "assertGreenRunStands"), /ledger\.tests\.full\b/);
});
