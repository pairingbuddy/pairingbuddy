// With no human, a session's own doubt about the step pb names never holds the run: the coding skill says to set it aside
// with pb question add and take the step. The Stop hook backs it up (run-hooks.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

test("the coding skill says a doubt about pb's next step is set aside and the step taken, under the auto policy", () => {
  const skill = readFileSync(join(ROOT, "skills", "coding", "SKILL.md"), "utf8");

  assert.match(skill, /doubt[^.\n]*next step pb names[^\n]*pb question add[^\n]*take the step/i);
});

// A stop pb names (a [HUMAN] task, the plan done, a line only the human types) is pb's, not a doubt: filing a question
// about it gets it answered by default and hides the stop. The session reports it and ends the turn.
const STOP_RULE = /stop pb names[^\n]*\[HUMAN\] task[^\n]*plan[^\n]*done[^\n]*human[^\n]*(do not|never) file a question[^\n]*report it/i;

test("the coding skill says a stop pb names is reported, never filed as a question", () => {
  const skill = readFileSync(join(ROOT, "skills", "coding", "SKILL.md"), "utf8");

  assert.match(skill, STOP_RULE);
});

test("the SessionStart note for a session with no human says a stop pb names is reported, never filed as a question", () => {
  const hook = readFileSync(join(ROOT, "hooks", "session-start.mjs"), "utf8");

  assert.match(hook, STOP_RULE);
});

test("the Stop hook's no-human rule and its unit-with-no-run step say a stop pb names is reported, never filed as a question", async () => {
  const stopHook = readFileSync(join(ROOT, "hooks", "stop.mjs"), "utf8");
  const { UNIT_WITH_NO_RUN } = await import("../../shared-node/next-action.mjs");

  assert.match(stopHook.match(/const NO_HUMAN_RULE = "([^\n]*)";/)[1], STOP_RULE);
  assert.match(UNIT_WITH_NO_RUN, STOP_RULE);
});
