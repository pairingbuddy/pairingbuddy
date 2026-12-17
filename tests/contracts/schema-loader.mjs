// Loads contracts/skill-config.yaml into the skill schema the structure validator checks skills against.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseYaml, REPO_ROOT } from "./files.mjs";

const DEFAULT_SCHEMA_PATH = join(REPO_ROOT, "contracts", "skill-config.yaml");

export function loadSchema(schemaPath = DEFAULT_SCHEMA_PATH) {
  const raw = parseYaml(readFileSync(schemaPath, "utf8"));

  const frontmatter = Object.entries(raw.frontmatter.required).map(([name, rules]) => ({
    name,
    type: rules.type,
    minLength: rules.min_length ?? null,
  }));

  // Categories group skills by their category field; each skill also keeps its own sections.
  const categories = {};
  const skills = {};

  for (const [skillName, skillDef] of Object.entries(raw.skills)) {
    const categoryName = skillDef.category;
    categories[categoryName] ??= { name: categoryName, skills: [], sections: [], directories: [] };
    categories[categoryName].skills.push(skillName);

    const skillSections = (skillDef.sections ?? []).map((section) => ({ heading: section.heading }));
    skills[skillName] = {
      name: skillName,
      category: categoryName,
      sections: skillSections,
      directories: skillDef.directories ?? [],
    };

    // For backward compatibility, the category sections come from its first skill that has sections.
    if (categories[categoryName].sections.length === 0 && skillSections.length > 0) {
      categories[categoryName].sections = skillSections;
    }
  }

  return { frontmatter, categories, skills };
}

// The category a skill belongs to, or null.
export function getCategoryForSkill(schema, skillName) {
  return Object.values(schema.categories).find((category) => category.skills.includes(skillName)) ?? null;
}

// The skill's own definition with its own sections, or null.
export function getSkillDefinition(schema, skillName) {
  return schema.skills[skillName] ?? null;
}
