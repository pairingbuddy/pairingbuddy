// Agents specified in test-terminology.yaml MUST have a ## Definitions section containing the exact content from that file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { AGENTS_DIR, CONTRACTS_DIR, exists, loadYaml, readText } from "../contracts/files.mjs";

const config = loadYaml(join(CONTRACTS_DIR, "test-terminology.yaml"));

// The ## Definitions section content of an agent's markdown, stripped, or null.
function extractDefinitionsSection(content) {
  const sectionMatch = /^## Definitions\s*$/m.exec(content);
  if (!sectionMatch) return null;

  const sectionStart = sectionMatch.index + sectionMatch[0].length;
  const nextSection = /^## /m.exec(content.slice(sectionStart));
  const sectionContent = nextSection
    ? content.slice(sectionStart, sectionStart + nextSection.index)
    : content.slice(sectionStart);

  return sectionContent.trim();
}

for (const agentName of config.agents_requiring_definitions) {
  test(`agent definitions match canonical for ${agentName}`, () => {
    const agentPath = join(AGENTS_DIR, `${agentName}.md`);
    if (!exists(agentPath)) return;

    const definitions = extractDefinitionsSection(readText(agentPath));
    assert.notEqual(definitions, null, `Agent ${agentName} missing ## Definitions section`);

    const canonical = config.definitions_content.trim();

    assert.ok(
      definitions.includes(canonical),
      `Agent ${agentName} Definitions section does not contain canonical content.\nExpected:\n${canonical}\n\nFound:\n${definitions}`,
    );
  });
}
