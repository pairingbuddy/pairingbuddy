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

// A stop pb names (a [HUMAN] task, a line only the human types) is pb's, not a doubt: filing a question about it gets it
// answered by default and hides the stop. A step that is wrong is skipped (pb status --action --skip), and the turn ends
// only when pb says nothing can go on: never on a wrong step alone.
const STOP_RULE = /stop pb names[^\n]*\[HUMAN\] task[^\n]*human[^\n]*(do not|never) file a question/i;
const SKIP = /status --action --skip '[^\n]*nothing can go on/i;
const NO_END_ON_STOP = /report it and end the turn/i;

const sayAll = (text) => {
  assert.match(text, STOP_RULE);
  assert.match(text, SKIP);
  assert.doesNotMatch(text, NO_END_ON_STOP);
};

test("the coding skill says a stop pb names is never filed as a question, and a wrong step is skipped, never a reason to end", () => {
  sayAll(readFileSync(join(ROOT, "skills", "coding", "SKILL.md"), "utf8"));
});

test("the SessionStart note for a session with no human says the same", () => {
  sayAll(readFileSync(join(ROOT, "hooks", "session-start.mjs"), "utf8"));
});

test("the Stop hook's no-human rule and its unit-with-no-run step say the same", async () => {
  const { SKIP_RULE } = await import("../../shared-node/route-skip.mjs");
  const { UNIT_WITH_NO_RUN } = await import("../../shared-node/next-action.mjs");
  const stopHook = readFileSync(join(ROOT, "hooks", "stop.mjs"), "utf8");

  assert.match(stopHook, /noHumanRule\(SKIP_RULE\b/);
  sayAll(SKIP_RULE);
  sayAll(UNIT_WITH_NO_RUN);
});

// A defect the task's review found in the code under build is work, not a doubt: the session declares it (--defect), so pb's
// answer is to fix it, never to go on as the task says. Every text that tells a session with no human to file a doubt says so.
const DEFECT_RULE = /defect[^\n]*--defect/i;

test("the coding skill, the SessionStart note and the Stop hook say to declare a defect the review found", async () => {
  const { DEFECT_DOUBT } = await import("../../shared-node/route-skip.mjs");

  assert.match(readFileSync(join(ROOT, "skills", "coding", "SKILL.md"), "utf8"), DEFECT_RULE);
  assert.match(readFileSync(join(ROOT, "hooks", "session-start.mjs"), "utf8"), DEFECT_RULE);
  assert.match(DEFECT_DOUBT, DEFECT_RULE);
  assert.match(readFileSync(join(ROOT, "hooks", "stop.mjs"), "utf8"), /noHumanRule\(SKIP_RULE, DEFECT_DOUBT\)/);
});
