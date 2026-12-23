// Scenario: no stage handles a step's failure its own way. pb's answer to a runner call is read, and turned into the
// stage's next move, only by shared-node/step-recovery.mjs, which every stage inlines. These checks read the stage
// sources and the shared stage code, so a new stage or helper that reads pb's exit code or words, matches pb's words with
// its own pattern, or names a stop code as a literal fails here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { STEP_STOPS } from "../../shared-node/step-recovery.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const read = (file) => readFileSync(join(ROOT, file), "utf8");
const listed = (dir) => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(".mjs")).map((f) => `${dir}/${f}`);
const STAGES = listed("workflows-src/stages");
const SOURCES = [...STAGES, ...listed("workflows-src/shared")];
// Comments may say anything: only code counts.
const code = (text) => text.split("\n").filter((line) => !/^\s*\/\//.test(line)).join("\n").replace(/\/\/ .*$/gm, "");

export const answerReads = (text) => [...code(text).matchAll(/\bcli_(?:exit_code|output)\b/g)].map((m) => m[0]);
export const pbWordPatterns = (text) => [...code(text).matchAll(/\/\^pb: [^/]*\//g)].map((m) => m[0]);
export const stopLiterals = (text) => {
  const codes = Object.values(STEP_STOPS).join("|");
  return [...code(text).matchAll(new RegExp(`['"\`](?:stage stop )?(${codes})['"\`]`, "g"))].map((m) => m[1]);
};

test("the scans find an answer read, a pattern on pb's words and a stop literal", () => {
  assert.deepEqual(answerReads("if (relay.cli_exit_code === 0) x(relay.cli_output); // cli_output"), ["cli_exit_code", "cli_output"]);
  assert.deepEqual(pbWordPatterns("const R = /^pb: the run stopped/m; // /^pb: x/"), ["/^pb: the run stopped/"]);
  assert.deepEqual(stopLiterals("throw new StageHalted('step-failed'); run(['stage stop tests-red']); // 'step-failed'"), ["step-failed", "tests-red"]);
});

test("every stage inlines the one step-recovery module", () => {
  const missing = STAGES.filter((file) => !/^\/\/ pb-inline-module shared-node\/step-recovery\.mjs$/m.test(read(file)));
  assert.deepEqual(missing, []);
});

test("no stage or shared stage code reads pb's exit code or words itself", () => {
  const found = SOURCES.flatMap((file) => answerReads(read(file)).map((name) => `${file}: ${name}`));
  assert.deepEqual(found, []);
});

test("no stage or shared stage code matches pb's words with a pattern of its own", () => {
  const found = SOURCES.flatMap((file) => pbWordPatterns(read(file)).map((pattern) => `${file}: ${pattern}`));
  assert.deepEqual(found, []);
});

test("no stage or shared stage code names a stop code as a literal: it takes STEP_STOPS or a route's reason", () => {
  const found = SOURCES.flatMap((file) => stopLiterals(read(file)).map((stop) => `${file}: ${stop}`));
  assert.deepEqual(found, []);
});

test("the module is inlinable: no imports, every export a declaration", () => {
  const text = read("shared-node/step-recovery.mjs");
  assert.doesNotMatch(text, /^import /m);
  assert.doesNotMatch(text, /^export\s*[{*]/m);
});

test("pb's checkpoint routes a refused try by the module's refusalRoute, and keeps no step list of its own for it", () => {
  const cli = read("cli/pb.mjs");
  assert.match(cli, /\brefusalRoute\(\{ step, refused: /);
  assert.doesNotMatch(cli, /LEFT_AS_IS_STEPS/);
  assert.doesNotMatch(cli, /leave-blocked/, "a blocker named again is the one futility rule's repeat, not a route of its own");
});
