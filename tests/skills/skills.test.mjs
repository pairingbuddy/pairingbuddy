// Validation tests for skill files: structure (frontmatter, sections, directories) and references (file links, skill references).
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { SKILLS_DIR, exists, loadFrontmatter, loadSkillConfig, readText } from "../contracts/files.mjs";
import { extractFileReferences, extractSkillReferences, findBareReferences } from "../contracts/parsers.mjs";
import { getCategoryForSkill, getSkillDefinition, loadSchema } from "../contracts/schema-loader.mjs";
import { validateDirectories, validateFrontmatter, validateSections } from "../contracts/structure-validator.mjs";

const SCHEMA = loadSchema();
const config = loadSkillConfig();
const ALL_SKILLS = Object.keys(config.skills);

// === Structure tests ===

for (const skillName of ALL_SKILLS) {
  test(`skill frontmatter is valid for ${skillName}`, () => {
    const { metadata } = loadFrontmatter(join(SKILLS_DIR, skillName, "SKILL.md"));

    assert.notEqual(getCategoryForSkill(SCHEMA, skillName), null, `Unknown skill: ${skillName}`);

    const errors = validateFrontmatter(metadata, SCHEMA);

    assert.deepEqual(errors, [], errors.join("\n"));
  });

  test(`skill sections are valid for ${skillName}`, () => {
    const skillDef = getSkillDefinition(SCHEMA, skillName);
    assert.notEqual(skillDef, null, `Unknown skill: ${skillName}`);

    const errors = validateSections(readText(join(SKILLS_DIR, skillName, "SKILL.md")), skillDef);

    assert.deepEqual(errors, [], errors.join("\n"));
  });

  test(`skill directories are valid for ${skillName}`, () => {
    const skillDef = getSkillDefinition(SCHEMA, skillName);
    assert.notEqual(skillDef, null, `Unknown skill: ${skillName}`);

    const errors = validateDirectories(join(SKILLS_DIR, skillName), skillDef);

    assert.deepEqual(errors, [], errors.join("\n"));
  });
}

// === Reference tests ===
// A skill with no SKILL.md passes these: the structure tests catch the missing file.

for (const skillName of ALL_SKILLS) {
  // Bare references like `path/file.md` or bare URLs are not allowed, code blocks excluded.
  test(`skill file references use markdown links for ${skillName}`, () => {
    const skillMd = join(SKILLS_DIR, skillName, "SKILL.md");
    if (!exists(skillMd)) return;

    const bareRefs = findBareReferences(readText(skillMd));

    assert.deepEqual(
      bareRefs,
      [],
      `Skill '${skillName}': Non-markdown-link references found - use [text](path) syntax:\n${bareRefs.map((ref) => `  - ${ref}`).join("\n")}`,
    );
  });

  test(`skill file references exist for ${skillName}`, () => {
    const skillDir = join(SKILLS_DIR, skillName);
    const skillMd = join(skillDir, "SKILL.md");
    if (!exists(skillMd)) return;

    for (const filePath of extractFileReferences(readText(skillMd))) {
      assert.ok(
        exists(join(skillDir, filePath)),
        `Skill '${skillName}': References non-existent file '${filePath}'`,
      );
    }
  });

  // Every skill reference is valid: local, or declared external.
  test(`skill references are valid for ${skillName}`, () => {
    const skillMd = join(SKILLS_DIR, skillName, "SKILL.md");
    if (!exists(skillMd)) return;

    const skillRefs = extractSkillReferences(readText(skillMd));
    if (skillRefs.length === 0) return;

    const pluginName = config.plugin_name ?? "pairingbuddy";
    const localSkills = new Set(Object.keys(config.skills ?? {}));
    const externalSkills = config.external_skills ?? {};

    for (const [refPlugin, refSkill] of skillRefs) {
      if (refPlugin === pluginName) {
        assert.ok(
          localSkills.has(refSkill),
          `Skill '${skillName}': References unknown local skill '@${refPlugin}:${refSkill}' - not found in skills list`,
        );
      } else {
        const declaredExternal = externalSkills[refPlugin] ?? [];
        assert.ok(
          declaredExternal.includes(refSkill),
          `Skill '${skillName}': References external skill '@${refPlugin}:${refSkill}' - not declared in external_skills`,
        );
      }
    }
  });
}
