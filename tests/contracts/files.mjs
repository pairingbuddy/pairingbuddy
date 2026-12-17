// Reads the repo files the structural tests check: YAML configs, JSON schemas, and markdown with front matter.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import matter from "gray-matter";
import { parse } from "yaml";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const AGENTS_DIR = join(REPO_ROOT, "agents");
export const SKILLS_DIR = join(REPO_ROOT, "skills");
export const CONTRACTS_DIR = join(REPO_ROOT, "contracts");
export const SCHEMAS_DIR = join(CONTRACTS_DIR, "schemas");
export const PLUGIN_JSON = join(REPO_ROOT, ".claude-plugin", "plugin.json");

// YAML 1.1, as the contracts were written against.
export const parseYaml = (text) => parse(text, { version: "1.1" });

export const exists = existsSync;
export const readText = (path) => readFileSync(path, "utf8");
export const readJson = (path) => JSON.parse(readText(path));
export const loadYaml = (path) => parseYaml(readText(path));
export const loadAgentConfig = () => loadYaml(join(CONTRACTS_DIR, "agent-config.yaml"));
export const loadSkillConfig = () => loadYaml(join(CONTRACTS_DIR, "skill-config.yaml"));
export const loadPluginJson = () => readJson(PLUGIN_JSON);

// A markdown file's front matter as { metadata, content }, the content stripped.
export function loadFrontmatter(path) {
  const { data, content } = matter(readText(path), { engines: { yaml: parseYaml } });
  return { metadata: data, content: content.trim() };
}
