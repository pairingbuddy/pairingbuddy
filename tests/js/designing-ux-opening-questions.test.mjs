import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const skillText = () => readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");

const openingQuestionsSection = (text) =>
  text.match(/^#{1,6}\s*opening questions\b.*(?:\n(?!#{1,6}\s).*)*/im)?.[0] ?? "";

test("designing-ux SKILL asks the opening questions with AskUserQuestion covering users task world tools feel and example references", () => {
  const section = openingQuestionsSection(skillText());

  assert.notEqual(section, "", "SKILL.md has no Opening questions section");
  assert.match(section, /AskUserQuestion/, "opening questions are not asked with AskUserQuestion");
  assert.match(section, /who\b.*\buse/i, "opening questions do not ask who will use it");
  assert.match(section, /task/i, "opening questions do not ask the task");
  assert.match(section, /world/i, "opening questions do not ask about their world");
  assert.match(section, /tools|processes/i, "opening questions do not ask about existing tools");
  assert.match(section, /feel/i, "opening questions do not ask about the feel");
  assert.match(section, /example|reference/i, "opening questions do not ask for example sites and references");
});

test("designing-ux SKILL asks the opening questions before the design-domain stage and passes the answers to it as the exploration direction", () => {
  assert.fail("not implemented: skill-questions-before-domain-stage");
});
