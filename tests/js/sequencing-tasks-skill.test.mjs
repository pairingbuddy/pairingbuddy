import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sentencesSaying } from "./skill-router.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const skillText = () => readFileSync(join(ROOT, "skills", "sequencing-tasks", "SKILL.md"), "utf8");

test("skill-documents-human-marker", () => {
  const text = skillText();

  sentencesSaying("a task whose title starts `[HUMAN]` is a human task", text, /`\[HUMAN\]`/, /title/i, /human task/i);
  sentencesSaying("the marker may follow `Task N:`", text, /`\[HUMAN\]`/, /`Task N:`/);
  sentencesSaying("no agent runs a human task", text, /human task/i, /no agent/i, /run/i);
  sentencesSaying("`pb plan next` stops at a human task and prints its steps", text, /`pb plan next`/, /stops/i, /human task/i, /steps/i);
  sentencesSaying("only a person ticks a human task", text, /only a person/i, /tick/i);
});

const agentText = () => readFileSync(join(ROOT, "agents", "sequence-tasks.md"), "utf8");

// The type is settled while planning, with the human at hand, so a run never stops to ask it.
test("skill-requires-a-type-line-in-every-task", () => {
  const text = skillText();

  sentencesSaying("every task carries a `Type:` line", text, /every task/i, /`Type: <type>`/);
  sentencesSaying("the type is one of the five task types", text, /`new_feature`/, /`bug_fix`/, /`refactoring`/, /`config_change`/, /`spike`/);
});

test("sequence-tasks-agent-writes-a-type-line-and-asks-when-unsure", () => {
  const text = agentText();

  sentencesSaying("the agent writes a `Type:` line in every task", text, /every task/i, /`Type: <type>`/);
  sentencesSaying("an unclear type is asked at the human review", text, /unclear/i, /type/i, /Human Review/);
});

test("sequence-tasks-agent-writes-a-requirements-section", () => {
  const text = agentText();

  sentencesSaying("the agent writes a `## Requirements` section in the plan", text, /\bwrite a `## Requirements` section in the plan\b/i);
  sentencesSaying("the Requirements section is drawn from plan-requirements.json", text, /`## Requirements`/, /plan-requirements\.json/);
  sentencesSaying("the Requirements section holds summary, requirements, constraints and unknowns", text, /`## Requirements`/, /summary/i, /constraints/i, /unknowns/i);
});

test("sequence-tasks-agent-writes-an-architecture-section", () => {
  const text = agentText();

  sentencesSaying("the agent writes a `## Architecture` section in the plan", text, /\bwrite a `## Architecture` section in the plan\b/i);
  sentencesSaying("the Architecture section is drawn from plan-architecture.json", text, /`## Architecture`/, /plan-architecture\.json/);
  sentencesSaying("the Architecture section holds context, key decisions and affected components", text, /`## Architecture`/, /\bcontext\b/i, /\bdecisions\b/i, /\bcomponents\b/i);
});

// A unit that uses what an earlier unit of the plan adds must say so in a Depends on line, or pb builds it on the base
// without that work (seen live: T8b and T8c built on the base without T8a, duplicating its work).
test("skill-requires-depends-on-lines-between-units", () => {
  const text = skillText();

  sentencesSaying("a unit that uses an earlier unit's work gets a Depends on line", text, /`Depends on: <unit>`/, /earlier unit/i);
  sentencesSaying("the Depends on line names the unit heading exactly", text, /Depends on/, /heading/i, /exactly/i);
  sentencesSaying("without it pb builds the unit on the base", text, /without/i, /base/i);
  sentencesSaying("pb plan next --dry-run lists the problems", text, /`pb plan next <plan\.md> --dry-run`/, /problems/i);
});

test("sequence-tasks-agent-writes-depends-on-lines", () => {
  const text = agentText();

  sentencesSaying("the agent writes a Depends on line for a unit that uses an earlier unit's work", text, /`Depends on: <unit>`/, /earlier unit/i);
});

const planningText = () => readFileSync(join(ROOT, "skills", "planning", "SKILL.md"), "utf8");

test("planning-skill-checks-the-written-plan", () => {
  sentencesSaying("the orchestrator runs the plan check after the plan is written", planningText(), /plan next <plan_id> --dry-run/, /problems/i);
});

// The plan loop shows the notice pb gives when a unit opens on the base after a parked earlier letter of its tracer.
test("coding-skill-shows-opening-notices-and-goes-on", () => {
  const coding = readFileSync(join(ROOT, "skills", "coding", "SKILL.md"), "utf8");

  sentencesSaying("the session shows each notice to the human and goes on", coding, /`notices`/, /show/i, /never a stop/i);
});

// Every task leaves the whole suite green, or pb cannot end it and the plan stops (live: a task dropped old storage while
// the code that read it moved over only in later slices). A removal or rename others still use takes two steps.
const leavesSuiteGreen = (what, text) => {
  sentencesSaying(`${what}: every task leaves the whole test suite green`, text, /every task/i, /whole test suite green/i);
  sentencesSaying(`${what}: the old thing is removed in a later task once nothing reads it`, text, /next to the old/i, /later task/i, /nothing (still )?(reads|uses) it/i);
};

test("skill-keeps-every-task-green-with-removals-in-two-steps", () => leavesSuiteGreen("the skill", skillText()));

test("sequence-tasks-agent-keeps-every-task-green-with-removals-in-two-steps", () => leavesSuiteGreen("the agent", agentText()));

test("tracer-bullet-skill-keeps-every-task-green-with-removals-in-two-steps", () =>
  leavesSuiteGreen("the tracer-bullet skill", readFileSync(join(ROOT, "skills", "decomposing-tracer-bullets", "SKILL.md"), "utf8")));
