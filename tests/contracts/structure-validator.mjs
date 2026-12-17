import { existsSync } from "node:fs";
import { join } from "node:path";

import { extractHeadings } from "./markdown.mjs";

const lengthOf = (value) => [...String(value)].length;

export function validateFrontmatter(metadata, schema) {
  const errors = [];
  for (const rule of schema.frontmatter) {
    if (!(rule.name in metadata)) {
      errors.push(`Missing frontmatter field: ${rule.name}`);
      continue;
    }

    const value = metadata[rule.name];

    if (rule.type === "string" && typeof value !== "string") {
      errors.push(`Frontmatter '${rule.name}' must be a string`);
    }

    if (rule.minLength && lengthOf(value) < rule.minLength) {
      errors.push(`Frontmatter '${rule.name}' must be at least ${rule.minLength} chars`);
    }
  }
  return errors;
}

// Validates that the definition's required sections exist in content, in order.
export function validateSections(content, definition) {
  const errors = [];
  const headingTexts = extractHeadings(content)
    .filter((heading) => heading.level === 2)
    .map((heading) => `## ${heading.text}`);

  let lastIndex = -1;
  for (const section of definition.sections) {
    const index = headingTexts.indexOf(section.heading);
    if (index === -1) {
      errors.push(`Missing section: ${section.heading}`);
      continue;
    }
    if (index < lastIndex) errors.push(`Section out of order: ${section.heading}`);
    lastIndex = index;
  }
  return errors;
}

// Validates that the definition's required directories exist under the skill directory.
export function validateDirectories(skillDir, definition) {
  return definition.directories
    .filter((dirName) => !existsSync(join(skillDir, dirName)))
    .map((dirName) => `Missing directory: ${dirName}`);
}
