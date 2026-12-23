import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sentencesSaying } from "./skill-router.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const skillText = () => readFileSync(join(ROOT, "skills", "curating-guidance", "SKILL.md"), "utf8");

// Body of the section under `heading`, up to the next heading of the same or a higher level.
function sectionOf(markdown, heading) {
  const level = heading.match(/^#+/)[0].length;
  const lines = markdown.split("\n");
  const start = lines.indexOf(heading);
  assert.notEqual(start, -1, `skills/curating-guidance/SKILL.md has no "${heading}" section`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => {
    const m = l.match(/^(#+) /);
    return m && m[1].length <= level;
  });
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

// The curation rules of the curating-guidance skill. Placeholders only.

test("curate-guidance-drops-task-scoped-entries", () => {
  const skill = skillText();

  const classify = sectionOf(skill, "## Conversation");
  sentencesSaying("classifying drops task_scoped entries without asking", classify, /`task_scoped: true`/, /dropped without asking/i);

  const silent = sectionOf(skill, "## When No Human Can Answer");
  sentencesSaying("the no-human path removes task_scoped entries", silent, /drop/i, /`task_scoped: true`/);
  sentencesSaying("the no-human path leaves persistent entries as they stand", silent, /keep every persistent entry unchanged/i);
});

test("curate-guidance-input-schema-matches-marking", () => {
  // task_scoped is in both the skill's input and the schema: boolean, optional.
  const skill = skillText();
  const schema = JSON.parse(readFileSync(join(ROOT, "contracts", "schemas", "human-guidance.schema.json"), "utf8"));

  const input = sectionOf(skill, "## Input");
  sentencesSaying("the input marks task_scoped optional", input, /optionally/i, /`task_scoped`/);
  assert.match(skill, /`task_scoped: true`/, "the skill must use task_scoped as a boolean");

  const entry = schema.properties.guidance.items;
  assert.equal(entry.properties?.task_scoped?.type, "boolean", "the canonical task_scoped must be a boolean");
  assert.ok(!(entry.required ?? []).includes("task_scoped"), "the canonical task_scoped must not be required");
});

test("skill-classifies-and-persists", () => {
  const text = skillText();

  sentencesSaying("it reads human-guidance.json", text, /read/i, /`\.pairingbuddy\/human-guidance\.json`/);
  sentencesSaying("it reads task.json", text, /read/i, /`\.pairingbuddy\/task\.json`/);
  sentencesSaying("it drops task-specific entries", text, /drop/i, /task-specific/i);
  sentencesSaying("it drops task_scoped entries", text, /drop/i, /`task_scoped`/);
  sentencesSaying("it keeps general entries", text, /keep/i, /general/i);
  sentencesSaying("it consolidates similar entries", text, /consolidat/i, /similar/i);
  sentencesSaying("approved entries get persistent true", text, /approved/i, /`"persistent": true`/);
});
test("skill-silent-carry-over-without-human", () => {
  const text = skillText();

  sentencesSaying("it checks first whether a human can answer", text, /first/i, /human/i);
  sentencesSaying("AskUserQuestion being denied means no human", text, /AskUserQuestion/, /no human/i);
  sentencesSaying("`claude -p` means no human", text, /`claude -p`/, /no human/i);
  // The check once ran `echo "$PAIRINGBUDDY_GATE_POLICY/$CLAUDE_CODE_ENTRYPOINT"`, and that Bash call cost a lab run's human a
  // permission prompt. SessionStart now says it, so the skill reads its session context and runs no Bash for it.
  sentencesSaying("the check reads the SessionStart no-human block", text, /`<pairingbuddy-no-human>`/, /SessionStart/);
  assert.doesNotMatch(text, /echo "\$|\$PAIRINGBUDDY_GATE_POLICY|\$CLAUDE_CODE_ENTRYPOINT/, "the skill prints no environment variable with Bash");
  sentencesSaying("the auto policy means no human", text, /auto/i, /policy/i, /no human/i);
  sentencesSaying("with no human it carries the guidance over silently", text, /no human/i, /silent/i, /carr/i);
  sentencesSaying("it keeps persistent entries", text, /keep/i, /persistent/i);
  sentencesSaying("it drops task-scoped entries", text, /drop/i, /task.scoped/i);
  sentencesSaying("it asks nothing", text, /ask nothing|never ask|do not ask/i);
  sentencesSaying("it never asks in chat", text, /(never|do not|don't) ask/i, /chat/i);
  sentencesSaying("it returns so the workflow goes on to cleanup", text, /return/i, /cleanup/i);
});
test("skill-reviews-with-human-and-records-feedback", () => {
  const text = skillText();

  sentencesSaying("it presents the proposed carry-over with AskUserQuestion", text, /present/i, /`AskUserQuestion`/);
  sentencesSaying("the proposal shows what it keeps, drops and consolidates", text, /keep/i, /drop/i, /consolidat/i);
  sentencesSaying("the human can add new persistent guidance", text, /add/i, /new/i, /persistent/i);
  sentencesSaying("it loops on feedback", text, /feedback/i, /loop|again|redo/i);
  sentencesSaying("it exits only on explicit approval", text, /explicit/i, /approv/i);
  sentencesSaying("it writes the file only after approval", text, /only/i, /approv/i, /writ/i);
});

// The gate knows the skill's question by its header, and denies it under auto mode so the run is never stopped there.
test("skill-marks-its-question-for-the-gate", () => {
  sentencesSaying("its AskUserQuestion carries the header Guidance", skillText(), /`AskUserQuestion`/, /header/i, /`Guidance`/);
});

// Asking at every task to approve the same entries broke the flow on a real project, so an unchanged carry-over asks nobody.
test("skill-asks-nothing-when-nothing-changes", () => {
  const text = skillText();

  sentencesSaying("a proposal that changes nothing asks nothing", text, /nothing to drop/i, /ask nothing/i);
  sentencesSaying("the bootstrap offer is made only when the file is missing", text, /bootstrap/i, /only/i, /missing/i);
});

// No run is open while the skill runs, so it records what it did on the open unit and pb run open moves it into the report.
test("skill-leaves-a-curation-record", () => {
  const text = skillText();

  sentencesSaying("it records the curation with pb guidance record", text, /`pb guidance record --mode <mode> --kept <n> --dropped <n>`/);
  sentencesSaying("mode auto means nobody was asked", text, /`auto`/, /nobody was asked/i);
  sentencesSaying("a real doubt with no human goes in --doubt and the entries stay", text, /`--doubt/, /unchanged/i);
  assert.doesNotMatch(text, /`curated`/, "the skill never writes the record into human-guidance.json");
});
