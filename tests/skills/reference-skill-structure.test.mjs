// Structural validation tests for reference skills: one test per reference skill and per check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join, resolve } from "node:path";

import { SKILLS_DIR, exists, loadFrontmatter, loadSkillConfig, readText } from "../contracts/files.mjs";

// Maximum lengths per Claude Code docs.
const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;
const MAX_SKILL_LINES = 500;
const TOC_REQUIRED_LINE_THRESHOLD = 100;

const config = loadSkillConfig();
const REFERENCE_SKILLS = Object.entries(config.skills)
  .filter(([, skillConfig]) => skillConfig.category === "reference")
  .map(([name]) => name);

const lengthOf = (text) => [...text].length;
const lineCount = (text) => text.trim().split("\n").length;

// Relative links like [text](./file.md) or [text](file.md): the paths.
const extractMarkdownLinks = (content) =>
  [...content.matchAll(/\[([^\]]+)\]\((\.\/[^)]+|[^/)][^)]*\.md)\)/g)].map((match) => match[2]);

// Runs the check on the skill file. A missing file has nothing to check: its own test, "skill file exists", reports it.
function withSkillFile(skillName, body) {
  const skillFile = join(SKILLS_DIR, skillName, "SKILL.md");
  if (exists(skillFile)) body(skillFile);
}

for (const skillName of REFERENCE_SKILLS) {
  test(`reference skill file exists for ${skillName}`, () => {
    const skillFile = join(SKILLS_DIR, skillName, "SKILL.md");

    assert.ok(exists(skillFile), `Skill file not found at ${skillFile}`);
  });

  test(`reference skill has required frontmatter for ${skillName}`, () => {
    withSkillFile(skillName, (skillFile) => {
      const { metadata } = loadFrontmatter(skillFile);

      const { name, description } = metadata;
      assert.ok(name !== undefined && name !== null, "Frontmatter missing 'name' field");
      assert.equal(typeof name, "string", "name must be a string");
      assert.ok(lengthOf(name) <= MAX_NAME_LENGTH, `name exceeds ${MAX_NAME_LENGTH} characters: ${lengthOf(name)}`);

      assert.ok(description !== undefined && description !== null, "Frontmatter missing 'description' field");
      assert.equal(typeof description, "string", "description must be a string");
      assert.ok(description.trim(), "description cannot be empty");
      assert.ok(
        lengthOf(description) <= MAX_DESCRIPTION_LENGTH,
        `description exceeds ${MAX_DESCRIPTION_LENGTH} characters: ${lengthOf(description)}`,
      );
    });
  });

  test(`reference skill name matches directory for ${skillName}`, () => {
    withSkillFile(skillName, (skillFile) => {
      const { name } = loadFrontmatter(skillFile).metadata;

      assert.equal(name, skillName, `Frontmatter name '${name}' does not match directory '${skillName}'`);
    });
  });

  test(`reference skill is under 500 lines for ${skillName}`, () => {
    withSkillFile(skillName, (skillFile) => {
      const lines = lineCount(loadFrontmatter(skillFile).content);

      assert.ok(lines <= MAX_SKILL_LINES, `SKILL.md has ${lines} lines, exceeds ${MAX_SKILL_LINES} line limit`);
    });
  });

  test(`reference skill has required sections for ${skillName}`, () => {
    withSkillFile(skillName, (skillFile) => {
      const requiredSections = config.skills[skillName].sections ?? [];
      const content = readText(skillFile);

      for (const { heading } of requiredSections) {
        assert.ok(content.includes(heading), `Missing required section: '${heading}'`);
      }
    });
  });

  test(`reference skill links resolve for ${skillName}`, () => {
    withSkillFile(skillName, (skillFile) => {
      const skillDir = dirname(skillFile);

      const missing = extractMarkdownLinks(readText(skillFile))
        .filter((link) => !link.startsWith("#"))
        .filter((link) => !exists(resolve(skillDir, link)));

      assert.deepEqual(missing, [], `Links to non-existent files: ${missing}`);
    });
  });

  test(`reference skill linked files have a toc if over 100 lines for ${skillName}`, () => {
    withSkillFile(skillName, (skillFile) => {
      const skillDir = dirname(skillFile);
      const filesNeedingToc = [];

      for (const link of extractMarkdownLinks(readText(skillFile))) {
        if (link.startsWith("#") || !link.endsWith(".md")) continue;

        const linkedFile = resolve(skillDir, link);
        if (!exists(linkedFile)) continue;

        const fileContent = readText(linkedFile);
        const lines = lineCount(fileContent);
        if (lines > TOC_REQUIRED_LINE_THRESHOLD && !fileContent.includes("## Contents")) {
          filesNeedingToc.push(`${link} (${lines} lines)`);
        }
      }

      assert.deepEqual(filesNeedingToc, [], `Files >100 lines missing '## Contents': ${filesNeedingToc}`);
    });
  });
}
