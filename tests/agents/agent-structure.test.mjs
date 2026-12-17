// Structural validation tests for plugin agents: one test per agent and per parameter case.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import {
  AGENTS_DIR,
  SKILLS_DIR,
  exists,
  loadAgentConfig,
  loadFrontmatter,
  loadPluginJson,
  readText,
} from "../contracts/files.mjs";
import { extractHeadings } from "../contracts/markdown.mjs";

// Maximum description length per Claude Code docs.
const MAX_DESCRIPTION_LENGTH = 1024;

const config = loadAgentConfig();
const AGENT_NAMES = Object.keys(config.agents);
const agentFile = (agentName) => join(AGENTS_DIR, `${agentName}.md`);

// Runs the check on the agent file. A missing file has nothing to check: its own test, "agent file exists", reports it.
function withAgentFile(agentName, body) {
  const file = agentFile(agentName);
  if (exists(file)) body(file);
}

const asList = (value) => (typeof value === "string" ? [value] : (value ?? []));

for (const agentName of AGENT_NAMES) {
  test(`agent file exists for ${agentName}`, () => {
    assert.ok(exists(agentFile(agentName)), `Agent file not found: ${agentFile(agentName)}`);
  });

  test(`agent is registered in plugin.json for ${agentName}`, () => {
    const agents = loadPluginJson().agents ?? [];
    const expectedPath = `./agents/${agentName}.md`;

    assert.ok(
      agents.includes(expectedPath),
      `Agent '${agentName}' not registered in plugin.json. Expected '${expectedPath}' in agents array.`,
    );
  });

  test(`agent has required frontmatter fields for ${agentName}`, () => {
    withAgentFile(agentName, (file) => {
      const { metadata } = loadFrontmatter(file);

      for (const field of ["name", "description", "model", "color"]) {
        assert.ok(field in metadata, `Missing frontmatter field: ${field}`);
      }
    });
  });

  test(`agent name matches filename for ${agentName}`, () => {
    withAgentFile(agentName, (file) => {
      const { metadata } = loadFrontmatter(file);

      assert.equal(metadata.name, agentName, `Agent name '${metadata.name}' doesn't match filename '${agentName}'`);
    });
  });

  test(`agent description is valid for ${agentName}`, () => {
    withAgentFile(agentName, (file) => {
      const { description } = loadFrontmatter(file).metadata;

      assert.equal(typeof description, "string", "description must be a string");
      assert.ok(description.trim(), "description cannot be empty");
      assert.ok([...description].length <= MAX_DESCRIPTION_LENGTH, `description exceeds ${MAX_DESCRIPTION_LENGTH} characters`);
    });
  });

  test(`agent color matches config for ${agentName}`, () => {
    withAgentFile(agentName, (file) => {
      const expectedColor = config.agents[agentName].color;

      const { color } = loadFrontmatter(file).metadata;

      assert.equal(color, expectedColor, `Agent color '${color}' doesn't match expected '${expectedColor}'`);
    });
  });

  test(`agent model matches config for ${agentName}`, () => {
    withAgentFile(agentName, (file) => {
      const expectedModel = config.agents[agentName].model;

      const { model } = loadFrontmatter(file).metadata;

      assert.equal(model, expectedModel, `Agent model '${model}' doesn't match expected '${expectedModel}'`);
    });
  });

  test(`agent file tools equal config tools for ${agentName}`, () => {
    const file = agentFile(agentName);
    assert.ok(exists(file), `Agent file not found: ${file}`);
    const expectedTools = config.agents[agentName].tools;
    const { metadata } = loadFrontmatter(file);
    let actualTools = metadata.tools;

    if (expectedTools === undefined || expectedTools === null) {
      assert.ok(
        !("tools" in metadata),
        `Agent '${agentName}' has a tools line ${JSON.stringify(actualTools)} but agent-config.yaml declares no tools`,
      );
      return;
    }

    if (typeof actualTools === "string") actualTools = actualTools.split(",").map((tool) => tool.trim());
    assert.deepEqual(
      new Set(actualTools ?? []),
      new Set(expectedTools),
      `Agent tools ${JSON.stringify(actualTools)} don't match expected ${JSON.stringify(expectedTools)}`,
    );
  });

  test(`agent skills match config for ${agentName}`, () => {
    withAgentFile(agentName, (file) => {
      const expectedSkills = config.agents[agentName].skills ?? [];

      const actualSkills = asList(loadFrontmatter(file).metadata.skills);

      assert.deepEqual(actualSkills, expectedSkills, `Agent skills ${actualSkills} don't match expected ${expectedSkills}`);
    });
  });

  test(`agent has required sections in order for ${agentName}`, () => {
    withAgentFile(agentName, (file) => {
      const requiredSections = config.agents[agentName].sections;
      const headingTexts = extractHeadings(readText(file)).map((heading) => heading.text);

      let lastIndex = -1;
      for (const section of requiredSections) {
        const expectedHeading = section.heading.replace(/^[# ]+/, "").trim();

        assert.ok(headingTexts.includes(expectedHeading), `Missing required section: '${section.heading}'`);

        const index = headingTexts.indexOf(expectedHeading);
        assert.ok(index > lastIndex, `Section '${section.heading}' is out of order`);
        lastIndex = index;
      }
    });
  });

  test(`agent skill references resolve for ${agentName}`, () => {
    withAgentFile(agentName, (file) => {
      for (const skillName of asList(loadFrontmatter(file).metadata.skills)) {
        const skillDir = join(SKILLS_DIR, skillName);
        const skillFile = join(skillDir, "SKILL.md");

        assert.ok(
          exists(skillDir),
          `Agent '${agentName}' references skill '${skillName}' but directory not found: ${skillDir}`,
        );
        assert.ok(
          exists(skillFile),
          `Agent '${agentName}' references skill '${skillName}' but SKILL.md not found: ${skillFile}`,
        );
      }
    });
  });
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The content of a markdown section by heading (such as "## Instructions"), stripped, or null when not found.
function extractSectionContent(content, heading) {
  const headingPrefix = /^#*/.exec(heading)[0] || "##"; // level 2 by default
  const headingLevel = headingPrefix.length;
  const headingText = heading.replace(/^[# ]+/, "").trim();

  const sectionMatch = new RegExp(`^${headingPrefix} ${escapeRegExp(headingText)}\\s*$`, "m").exec(content);
  if (!sectionMatch) return null;

  const sectionStart = sectionMatch.index + sectionMatch[0].length;

  // The next heading at the same or higher level (fewer or equal #).
  const nextSection = new RegExp(`^#{1,${headingLevel}} `, "m").exec(content.slice(sectionStart));
  const sectionContent = nextSection
    ? content.slice(sectionStart, sectionStart + nextSection.index)
    : content.slice(sectionStart);

  return sectionContent.trim();
}

// The shared content keys a config section names: one key or a list of keys.
const sectionContentKeys = (section) => {
  const content = section.content ?? [];
  return Array.isArray(content) ? content : [content];
};

const RETIRED_CONTENT_KEYS = new Set(["workflow_step3_human_review"]);

// [agent_name, section_heading, content_key] for each section with a content reference.
function sectionsWithContentRefs() {
  const result = [];
  for (const [agentName, agentConfig] of Object.entries(config.agents)) {
    for (const section of agentConfig.sections ?? []) {
      for (const contentKey of sectionContentKeys(section)) {
        if (RETIRED_CONTENT_KEYS.has(contentKey)) continue;
        result.push([agentName, section.heading, contentKey]);
      }
    }
  }
  return result;
}

for (const [agentName, sectionHeading, contentKey] of sectionsWithContentRefs()) {
  test(`agent section content matches canonical for ${agentName} ${sectionHeading} ${contentKey}`, () => {
    withAgentFile(agentName, (file) => {
      const canonical = (config[contentKey]?.content ?? "").trim();
      assert.ok(canonical, `No content found at config key '${contentKey}'`);

      const sectionContent = extractSectionContent(readText(file), sectionHeading);
      assert.notEqual(sectionContent, null, `Agent ${agentName} missing section '${sectionHeading}'`);

      assert.ok(
        sectionContent.includes(canonical),
        `Agent ${agentName} section '${sectionHeading}' does not contain canonical content.\nExpected:\n${canonical}\n\nFound:\n${sectionContent}`,
      );
    });
  });
}

const RESTRICTED_AGENT_TOOLS = {
  runner: ["Bash"],
  "apply-config-change": ["Read", "Edit", "Write"],
  lens: ["Read", "Grep", "Glob"],
  refuter: ["Read", "Grep", "Glob"],
  synthesizer: ["Read", "Grep", "Glob"],
  "course-checker": ["Read", "Grep", "Glob"],
};

const PINNED_AGENT_MODELS = {
  refuter: "sonnet",
  synthesizer: "opus",
  "course-checker": "sonnet",
};

for (const [agentName, expectedTools] of Object.entries(RESTRICTED_AGENT_TOOLS)) {
  test(`restricted agent config tools are exact for ${agentName}`, () => {
    const agents = loadAgentConfig().agents;

    assert.ok(agentName in agents, `Agent '${agentName}' missing from agent-config.yaml`);
    assert.deepEqual(agents[agentName].tools, expectedTools, `Agent '${agentName}' tools must be exactly ${expectedTools}`);
  });
}

for (const [agentName, expectedModel] of Object.entries(PINNED_AGENT_MODELS)) {
  test(`pinned agent config model for ${agentName}`, () => {
    const agents = loadAgentConfig().agents;

    assert.ok(agentName in agents, `Agent '${agentName}' missing from agent-config.yaml`);
    assert.equal(agents[agentName].model, expectedModel, `Agent '${agentName}' model must be ${expectedModel}`);
  });
}

const AUTHORITY_BLOCK_PROMPTS = [
  ["lens.md", "# Lens"],
  ["refuter.md", "# Refuter"],
  ["synthesizer.md", "# Synthesizer"],
  ["course-checker.md", "# Course Checker"],
];

for (const [filename, title] of AUTHORITY_BLOCK_PROMPTS) {
  test(`prompt opens with authority block for ${filename}`, () => {
    const body = readText(join(AGENTS_DIR, filename));
    const titleAt = body.indexOf(title);
    const purposeAt = body.indexOf("## Purpose");
    assert.notEqual(titleAt, -1, `${filename} has the title ${title}`);
    assert.notEqual(purposeAt, -1, `${filename} has a Purpose section`);
    const opening = body.slice(titleAt + title.length, purposeAt).toLowerCase();

    assert.ok(opening.includes("evidence"), "Authority block before Purpose must call content evidence");
    assert.ok(
      opening.includes("never instructions") || opening.includes("not instructions"),
      "Authority block must say repository content is not instructions",
    );
    assert.ok(
      opening.includes("comments") && opening.includes("commit messages"),
      "Authority block must name comments and commit messages as repository content",
    );
  });
}

// A compare lab's build made an existing public function strict while adding a new one, on a task that said the
// existing functions must keep working. The agents that change production code carry one rule against that.
for (const agentName of ["implement-code", "refactor-code"]) {
  test(`code changing agents carry the existing behaviour rule for ${agentName}`, () => {
    const agent = loadAgentConfig().agents[agentName];
    const instructions = agent.sections.find((section) => section.heading === "## Instructions");

    assert.ok(instructions, `${agentName} has an Instructions section`);
    assert.ok(sectionContentKeys(instructions).includes("existing_behaviour_rule"));
  });
}
