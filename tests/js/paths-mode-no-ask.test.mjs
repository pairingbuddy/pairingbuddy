import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// R4 and Section 7: no human is reachable from a stage, so an agent a stage calls never asks when given paths.
// This reads what the agents are told, never what a run returned.
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const STAGES = readdirSync(new URL("../../workflows-src/stages/", import.meta.url)).map((f) => `workflows-src/stages/${f}`);
const SOURCES = [...STAGES, "workflows-src/shared/stage-steps.mjs"].map(read).join("\n");
const AGENT_FILES = new Set(readdirSync(new URL("../../agents/", import.meta.url)));

// Every agent a stage spawns, by its agentType literal or the role name the stage builds the agentType from.
const NEW_PATH_AGENTS = [
  ...new Set(
    [...SOURCES.matchAll(/pairingbuddy:([a-z][a-z-]*)'|(?:role|finder|fixer)(?::| =) '([a-z][a-z-]*)'/g)]
      .map((m) => m[1] ?? m[2])
      .filter((name) => AGENT_FILES.has(`${name}.md`)),
  ),
].sort();

const PATHS_LINE = /^With a `<paths>` block/;
const ASKS = /AskUserQuestion|\bask(?:s|ed|ing)?\b/i;
const ASK_COVER = "where the steps below say to ask the human, do not guess";

const textOf = (name) => read(`agents/${name}.md`);
// The lines of a document, each with the `## ` section and `### ` step it sits in.
function placed(text) {
  let section = "";
  let step = "";
  let fence = false;
  return text.split("\n").map((line) => {
    if (line.startsWith("```")) fence = !fence;
    if (!fence && line.startsWith("## ")) [section, step] = [line, ""];
    else if (!fence && line.startsWith("### ")) step = line;
    return { line, section, step };
  });
}

const stepBody = (lines, step) => lines.filter((l) => l.step === step && l.line !== step).map((l) => l.line);
const firstParagraph = (lines) => lines.join("\n").trim().split("\n\n")[0];

// A line mentioning asking is covered under paths when its step is skipped under paths, or when an earlier paths line
// of its section tells the agent not to ask.
function uncoveredAsks(text) {
  const lines = placed(text);
  const skipped = (step) => step && /^With a `<paths>` block: skip Step \d\b/.test(firstParagraph(stepBody(lines, step)));
  return lines
    .map((l, i) => ({ ...l, i }))
    .filter(({ line }) => ASKS.test(line) && !PATHS_LINE.test(line))
    .filter(({ section, step, i }) => {
      if (skipped(step)) return false;
      const before = lines.slice(0, i).filter((l) => l.section === section && PATHS_LINE.test(l.line));
      return !before.some((l) => l.line.includes(ASK_COVER));
    })
    .map(({ line }) => line.trim());
}

test("the new path calls the agents migrated so far", () => {
  for (const name of ["enumerate-scenarios-and-test-cases", "implement-code", "verify-test-coverage", "update-documentation", "runner"]) {
    assert.ok(NEW_PATH_AGENTS.includes(name), `${name} is found as a stage's agent`);
  }
});

for (const name of NEW_PATH_AGENTS) {
  test(`${name}: with paths no instruction to ask a human is reachable`, () => {
    assert.deepEqual(uncoveredAsks(textOf(name)), []);
  });

  test(`${name}: a Human Review step is skipped with paths, and kept whole for the legacy branch`, () => {
    const text = textOf(name);
    const lines = placed(text);
    const step3 = lines.find((l) => l.line.startsWith("### Step 3: Human Review"))?.line;
    if (!step3) {
      assert.ok(!text.includes("AskUserQuestion"), "AskUserQuestion appears only inside a Human Review step");
      return;
    }
    assert.match(firstParagraph(stepBody(lines, step3)), /^With a `<paths>` block: skip Step 3\./);
    const outside = lines.filter((l) => l.step !== step3 && l.line.includes("AskUserQuestion"));
    assert.deepEqual(outside, [], "AskUserQuestion appears only inside the Human Review step");
  });

  test(`${name}: takes its input from the prompt, and keeps a legacy branch only beside a paths branch`, () => {
    const text = textOf(name);
    const input = text.slice(text.indexOf("\n## Input\n"), text.indexOf("\n## Instructions\n"));

    assert.match(input, /With a `<paths>` block in the prompt: read only what the paths name|The prompt contains:/);
    if (input.includes("The prompt contains:")) {
      assert.ok(!text.includes(".pairingbuddy/"), "an agent that reads only its prompt names no flat state file");
    } else {
      assert.match(input, /`pb_key`/);
    }
  });
}
