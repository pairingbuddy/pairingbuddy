import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const skillText = () => readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");

const isHeading = (line) => /^#{1,6}\s/.test(line);

const openingQuestionsSection = (text) => {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^#{1,6}\s*opening questions\b/i.test(line));
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const next = rest.findIndex(isHeading);
  const body = next === -1 ? rest : rest.slice(0, next);
  return [lines[start], ...body].join("\n");
};

test("designing-ux SKILL asks the opening questions with AskUserQuestion covering users task world tools feel and example references", () => {
  const section = openingQuestionsSection(skillText());

  assert.notEqual(section, "", "SKILL.md has no Opening questions section");
  assert.match(section, /AskUserQuestion/, "opening questions are not asked with AskUserQuestion");
  assert.match(section, /who will use it/i, "opening questions do not ask who will use it");
  assert.match(section, /the one task they come to do/i, "opening questions do not ask the task");
  assert.match(section, /what is their world/i, "opening questions do not ask about their world");
  assert.match(section, /tools or processes they use today/i, "opening questions do not ask about existing tools");
  assert.match(section, /what should it feel like/i, "opening questions do not ask about the feel");
  assert.match(section, /example sites or references/i, "opening questions do not ask for example sites and references");
});

test("designing-ux SKILL asks the opening questions before the design-domain stage and passes the answers to it as the exploration direction", () => {
  const text = skillText();
  const section = openingQuestionsSection(text);

  assert.notEqual(section, "", "SKILL.md has no Opening questions section");
  assert.match(section, /before[^.\n]*design-domain/i, "opening questions are not asked before the design-domain stage");
  assert.match(section, /exploration direction|direction of the exploration/i, "answers are not passed as the exploration direction");

  const headingAt = text.search(/^#{1,6}\s*opening questions\b/im);
  const domainAt = text.indexOf("design-domain");
  assert.notEqual(headingAt, -1, "SKILL.md has no Opening questions heading");
  assert.notEqual(domainAt, -1, "SKILL.md never names the design-domain stage");
  assert.ok(headingAt <= domainAt, "the design-domain stage is named before the opening questions");
});
