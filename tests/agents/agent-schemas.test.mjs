// Agents document their input/output schemas inline. These must match the canonical schemas in contracts/schemas/:
// property names, structure and enum values must be consistent to prevent drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { AGENTS_DIR, SCHEMAS_DIR, exists, loadAgentConfig, readJson, readText } from "../contracts/files.mjs";

const config = loadAgentConfig();
const AGENTS = Object.keys(config.agents);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isEmpty = (value) => (Array.isArray(value) ? value.length === 0 : Object.keys(value).length === 0);
const sameSet = (a, b) => a.size === b.size && [...a].every((item) => b.has(item));
const sorted = (set) => [...set].sort();

// The text of a ## section, from its heading to the next ## heading, or null when there is no such section.
function sectionText(content, sectionName) {
  const sectionMatch = new RegExp(`^## ${sectionName}\\s*$`, "m").exec(content);
  if (!sectionMatch) return null;

  const sectionStart = sectionMatch.index + sectionMatch[0].length;
  const rest = content.slice(sectionStart);
  const nextSection = /^## /m.exec(rest);
  return nextSection ? rest.slice(0, nextSection.index) : rest;
}

// Every ```json block in the text.
const jsonBlocks = (text) => [...text.matchAll(/```json\s*\n([\s\S]*?)\n```/g)].map((match) => match[1]);

// The simplified schema format agents use ({ "property": "string (description)", "nested": { ... } }), as an object
// with the same property names and nesting. Anything that does not parse is an empty object.
function parseSimplifiedSchema(jsonText) {
  const cleaned = jsonText
    .replace(/"string[^"]*"/g, '"__string__"')
    .replace(/"integer[^"]*"/g, "0")
    .replace(/"\[array[^"]*\]"/g, "[]")
    .replace(/"[a-z_]+(\s*\|\s*[a-z_]+)+"/g, '"__enum__"'); // "type | type | type" enum patterns

  try {
    return JSON.parse(cleaned);
  } catch {
    return {};
  }
}

// The simplified schemas of every JSON block in a section (agents may document multiple inputs), or null.
function extractJsonFromSection(content, sectionName) {
  const text = sectionText(content, sectionName);
  if (text === null) return null;

  const schemas = jsonBlocks(text)
    .map(parseSimplifiedSchema)
    .filter((parsed) => !isEmpty(parsed));
  return schemas.length > 0 ? schemas : null;
}

// Every property name in a schema structure, nested names dotted. Dynamic keys such as <runner_id> become <key>.
function extractPropertyNames(obj, prefix = "") {
  const names = new Set();
  if (!isObject(obj)) return names;
  for (const [rawKey, value] of Object.entries(obj)) {
    const key = rawKey.startsWith("<") && rawKey.endsWith(">") ? "<key>" : rawKey;
    const fullName = prefix ? `${prefix}.${key}` : key;
    names.add(fullName);
    if (isObject(value)) {
      extractPropertyNames(value, fullName).forEach((name) => names.add(name));
    } else if (Array.isArray(value) && value.length > 0 && isObject(value[0])) {
      extractPropertyNames(value[0], `${fullName}[]`).forEach((name) => names.add(name));
    }
  }
  return names;
}

// Property names from a JSON Schema, with <key> for the dynamic keys of additionalProperties.
function extractPropertiesFromJsonSchema(schema, prefix = "") {
  const names = new Set();

  for (const [propName, propSchema] of Object.entries(schema.properties ?? {})) {
    const fullName = prefix ? `${prefix}.${propName}` : propName;
    names.add(fullName);

    if (propSchema.type === "object") {
      if ("additionalProperties" in propSchema) {
        const addProps = propSchema.additionalProperties;
        if (isObject(addProps) && addProps.type === "object") {
          names.add(`${fullName}.<key>`);
          extractPropertiesFromJsonSchema(addProps, `${fullName}.<key>`).forEach((name) => names.add(name));
        }
      } else {
        extractPropertiesFromJsonSchema(propSchema, fullName).forEach((name) => names.add(name));
      }
    } else if (propSchema.type === "array" && "items" in propSchema) {
      const items = propSchema.items;
      if (items.type === "object") {
        extractPropertiesFromJsonSchema(items, `${fullName}[]`).forEach((name) => names.add(name));
      }
    }
  }

  return names;
}

// Agent docs may name a dynamic key <runner_id> or <config_name>: it matches the canonical <key>.
const normalizeDynamicKeys = (props) => new Set([...props].map((prop) => prop.replace(/<\w+>/g, "<key>")));

// Property path to enum values, such as { "priority_issues[].change_level": Set("domain", "strategic", "tactical") }.
function extractEnumsFromJsonSchema(schema, prefix = "") {
  const enums = new Map();

  for (const [propName, propSchema] of Object.entries(schema.properties ?? {})) {
    const fullName = prefix ? `${prefix}.${propName}` : propName;

    if ("enum" in propSchema) enums.set(fullName, new Set(propSchema.enum));

    if (propSchema.type === "object") {
      if ("additionalProperties" in propSchema) {
        const addProps = propSchema.additionalProperties;
        if (isObject(addProps) && addProps.type === "object") {
          extractEnumsFromJsonSchema(addProps, `${fullName}.<key>`).forEach((values, name) => enums.set(name, values));
        }
      } else {
        extractEnumsFromJsonSchema(propSchema, fullName).forEach((values, name) => enums.set(name, values));
      }
    } else if (propSchema.type === "array" && "items" in propSchema) {
      const items = propSchema.items;
      if (items.type === "object") {
        extractEnumsFromJsonSchema(items, `${fullName}[]`).forEach((values, name) => enums.set(name, values));
      }
    }
  }

  return enums;
}

// The enums an agent's simplified schema writes as "property": "value1 | value2 | value3".
function extractEnumsFromAgentSchema(jsonText) {
  const enums = new Map();
  for (const match of jsonText.matchAll(/"([^"]+)":\s*"([a-z_]+(?:\s*\|\s*[a-z_]+)+)"/g)) {
    enums.set(match[1], new Set(match[2].split("|").map((value) => value.trim())));
  }
  return enums;
}

function extractAllEnumsFromSection(content, sectionName) {
  const enums = new Map();
  const text = sectionText(content, sectionName);
  if (text === null) return enums;
  for (const block of jsonBlocks(text)) {
    extractEnumsFromAgentSchema(block).forEach((values, name) => enums.set(name, values));
  }
  return enums;
}

// [agent_name, name, schema_file] for the agent's inputs or outputs.
function agentRefs(kind) {
  const refs = [];
  for (const [agentName, agentConfig] of Object.entries(config.agents)) {
    for (const [name, definition] of Object.entries(agentConfig[kind] ?? {})) {
      refs.push([agentName, name, definition.schema]);
    }
  }
  return refs;
}

const agentFile = (agentName) => join(AGENTS_DIR, `${agentName}.md`);
const agentText = (agentName) => readText(agentFile(agentName));

for (const [kind, section, label] of [
  ["inputs", "Input", "input"],
  ["outputs", "Output", "output"],
]) {
  for (const [agentName, name, schemaFile] of agentRefs(kind)) {
    test(`agent ${label} schema matches canonical for ${agentName} ${name} ${schemaFile}`, () => {
      if (!exists(agentFile(agentName))) return;

      const agentSchemas = extractJsonFromSection(agentText(agentName), section);
      assert.ok(agentSchemas, `Could not extract JSON from ${section} section of ${agentName}`);

      const agentProps = new Set();
      for (const schema of agentSchemas) {
        normalizeDynamicKeys(extractPropertyNames(schema)).forEach((prop) => agentProps.add(prop));
      }
      const canonicalProps = extractPropertiesFromJsonSchema(readJson(join(SCHEMAS_DIR, schemaFile)));

      const missingInAgent = sorted(canonicalProps).filter((prop) => !agentProps.has(prop));
      assert.deepEqual(
        missingInAgent,
        [],
        `Schema drift detected in ${agentName} ${section} section for ${name}: missing from agent ${missingInAgent} (canonical schema: ${schemaFile})`,
      );
    });
  }
}

for (const agentName of AGENTS) {
  test(`agent has file creation restrictions section for ${agentName}`, () => {
    assert.ok(exists(agentFile(agentName)), `Agent file ${agentFile(agentName)} does not exist`);

    assert.ok(
      agentText(agentName).includes("### File Creation Restrictions"),
      `Agent ${agentName} is missing '### File Creation Restrictions' section`,
    );
  });
}

for (const agentName of AGENTS) {
  test(`agent file creation restrictions mention output files for ${agentName}`, () => {
    const outputs = config.agents[agentName].outputs ?? {};
    assert.ok(Object.keys(outputs).length > 0, `Agent ${agentName} must have outputs configured`);
    assert.ok(exists(agentFile(agentName)), `Agent file ${agentFile(agentName)} does not exist`);

    const match = /### File Creation Restrictions\s*\n([\s\S]*?)(?=\n##|\n\*\*Do NOT|$)/.exec(agentText(agentName));
    assert.ok(match, `Agent ${agentName} is missing '### File Creation Restrictions' section`);

    for (const [outputName, outputDef] of Object.entries(outputs)) {
      if (outputDef.return_only) continue;
      assert.ok(
        match[1].includes(outputDef.file),
        `Agent ${agentName} File Creation Restrictions does not mention configured output file '${outputDef.file}' for output '${outputName}'`,
      );
    }
  });
}

for (const [agentName, outputName] of agentRefs("outputs")) {
  test(`return only output declares no file for ${agentName} ${outputName}`, () => {
    const outputDef = config.agents[agentName].outputs[outputName];

    assert.ok(
      outputDef.return_only || "file" in outputDef,
      `Output ${outputName} of ${agentName} needs a file or return_only: true`,
    );
    assert.ok(
      !(outputDef.return_only && "file" in outputDef),
      `Return-only output ${outputName} of ${agentName} must not declare a file`,
    );
  });
}

test("apply-config-change output is return only", () => {
  const output = config.agents["apply-config-change"].outputs.config_change_result;
  const agentContent = agentText("apply-config-change");

  assert.equal(output.return_only, true);
  assert.ok(!agentContent.includes("config-change-result.json"));
});

test("update-documentation keeps its legacy files and gains a return", () => {
  const agent = config.agents["update-documentation"];

  for (const [name, file] of [
    ["files_changed", ".pairingbuddy/files-changed.json"],
    ["doc_config", ".pairingbuddy/doc-config.json"],
    ["task", ".pairingbuddy/task.json"],
  ]) {
    assert.equal(agent.inputs[name].file, file);
  }
  assert.equal(agent.outputs.docs_updated.file, ".pairingbuddy/docs-updated.json");
  assert.equal(agent.outputs.update_documentation_result.return_only, true);
});

test("update-documentation states the one input rule", () => {
  const content = agentText("update-documentation");

  assert.ok(content.includes("With no `<paths>` block"), "the legacy branch must stay stated");
  assert.ok(content.includes("With a `<paths>` block"));
  assert.ok(content.split("## Output").at(-1).includes("pb_key"));
});

test("update-documentation with paths never waits for a human", () => {
  const content = agentText("update-documentation");

  assert.ok(content.includes("With a `<paths>` block: skip Step 3"));
});

test("runner runs a list of commands and stops at the first failure", () => {
  const content = agentText("runner");

  assert.ok(content.includes("`<commands>`"));
  assert.ok(content.includes("stop at the first one that exits non-zero"));
  assert.ok(!content.includes("<command>`"));
});

for (const agentName of ["lens", "refuter"]) {
  test(`reviewer reads each changed file in full for ${agentName}`, () => {
    const content = agentText(agentName);

    assert.ok(content.split("## Instructions").at(-1).includes("read each changed file in full"));
  });
}

test("scenarios agent reads the code the task builds on before writing expected values", () => {
  const instructions = agentText("enumerate-scenarios-and-test-cases").split("## Instructions").at(-1);

  assert.ok(instructions.includes("read the existing code the task builds on"));
  assert.ok(instructions.includes("never restate a number that contradicts the task text"));
});

const scenariosResultSchema = () => readJson(join(SCHEMAS_DIR, "enumerate-scenarios-and-test-cases-result.schema.json"));

test("scenarios agent puts live or paid criteria in final checks never in tests", () => {
  const instructions = agentText("enumerate-scenarios-and-test-cases").split("## Instructions").at(-1);
  const schema = scenariosResultSchema();

  assert.ok("final_checks" in schema.properties);
  assert.ok(!schema.required.includes("final_checks"));
  assert.ok(instructions.includes("never a test case"));
  assert.ok(instructions.includes("final_checks"));
});

test("refuter never knocks down a factual mismatch as not a real problem", () => {
  const instructions = agentText("refuter").split("## Instructions").at(-1);

  assert.ok(instructions.includes("factual mismatch"));
  assert.ok(instructions.includes("never refute it as not a real problem"));
});

for (const [kind, section, label] of [
  ["inputs", "Input", "input"],
  ["outputs", "Output", "output"],
]) {
  for (const [agentName, name, schemaFile] of agentRefs(kind)) {
    test(`agent ${label} enum values match canonical for ${agentName} ${name} ${schemaFile}`, () => {
      // No agent file, or a canonical schema with no enums, leaves nothing to compare.
      if (!exists(agentFile(agentName))) return;

      const canonicalEnums = extractEnumsFromJsonSchema(readJson(join(SCHEMAS_DIR, schemaFile)));
      if (canonicalEnums.size === 0) return;

      const agentEnums = extractAllEnumsFromSection(agentText(agentName), section);

      for (const [canonicalProp, canonicalValues] of canonicalEnums) {
        // Just the property name: the last segment of the path.
        const propName = canonicalProp.split(".").at(-1).replace(/[[\]]+$/, "");
        if (!agentEnums.has(propName)) continue;

        const agentValues = agentEnums.get(propName);
        assert.ok(
          sameSet(agentValues, canonicalValues),
          `Enum value mismatch in ${agentName} ${section} for '${propName}':\n` +
            `  Agent has: ${sorted(agentValues)}\n` +
            `  Canonical has: ${sorted(canonicalValues)}\n` +
            `  Missing in agent: ${sorted(canonicalValues).filter((value) => !agentValues.has(value))}\n` +
            `  Extra in agent: ${sorted(agentValues).filter((value) => !canonicalValues.has(value))}`,
        );
      }
    });
  }
}

test("scenarios agent names a bug fix family or why there is none", () => {
  const instructions = agentText("enumerate-scenarios-and-test-cases").split("## Instructions").at(-1);
  const schema = scenariosResultSchema();

  const member = schema.properties.family.items;
  assert.deepEqual([...member.required].sort(), ["site", "test_case_ids", "why"]);
  assert.ok("family_none_reason" in schema.properties);
  assert.ok(!schema.required.includes("family"));
  assert.ok(instructions.includes("same mechanism"));
  assert.ok(instructions.includes("family_none_reason"));
});

test("pr drafter names the family of a bug fix from the task record", () => {
  const content = agentText("draft-pull-request");

  assert.ok(content.includes("`family`"));
  assert.ok(content.includes("where else the same bug was tested"));
});
