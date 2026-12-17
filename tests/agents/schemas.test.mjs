// Parameterized tests for the JSON state schemas in contracts/schemas/. The schema list comes from agent-config.yaml, the single source of truth.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import Ajv from "ajv";

import { SCHEMAS_DIR, exists, loadAgentConfig, readJson } from "../contracts/files.mjs";

const config = loadAgentConfig();
const SCHEMA_NAMES = config.schemas;
const EXPECTED_VERSION = config.schema_version;

// Draft-07 matches our pinned schema_version.
const ajv = new Ajv({ strict: false });

for (const schemaName of SCHEMA_NAMES) {
  test(`schema file exists for ${schemaName}`, () => {
    const schemaPath = join(SCHEMAS_DIR, schemaName);

    assert.ok(exists(schemaPath), `Schema file not found: ${schemaPath}`);
  });

  test(`schema declares expected version for ${schemaName}`, () => {
    const schemaPath = join(SCHEMAS_DIR, schemaName);
    if (!exists(schemaPath)) return;

    const schema = readJson(schemaPath);

    assert.ok("$schema" in schema, `Schema missing $schema declaration: ${schemaName}`);
    assert.equal(
      schema.$schema,
      EXPECTED_VERSION,
      `Schema version mismatch in ${schemaName}: expected '${EXPECTED_VERSION}', got '${schema.$schema}'`,
    );
  });

  test(`schema is valid json schema for ${schemaName}`, () => {
    const schemaPath = join(SCHEMAS_DIR, schemaName);
    if (!exists(schemaPath)) return;

    const schema = readJson(schemaPath);

    assert.equal(ajv.validateSchema(schema), true, JSON.stringify(ajv.errors));
  });
}

// [agent_name, schema_type, schema_name] for every input and output schema of every agent.
function agentSchemaRefs() {
  const refs = [];
  for (const [agentName, agentConfig] of Object.entries(config.agents)) {
    for (const [inputName, inputDef] of Object.entries(agentConfig.inputs)) {
      refs.push([agentName, `inputs.${inputName}.schema`, inputDef.schema]);
    }
    for (const [outputName, outputDef] of Object.entries(agentConfig.outputs)) {
      refs.push([agentName, `outputs.${outputName}.schema`, outputDef.schema]);
    }
  }
  return refs;
}

for (const [agentName, schemaType, schemaName] of agentSchemaRefs()) {
  test(`agent schema reference exists for ${agentName} ${schemaType} ${schemaName}`, () => {
    const schemaPath = join(SCHEMAS_DIR, schemaName);

    assert.ok(exists(schemaPath), `Agent '${agentName}' references non-existent ${schemaType}: ${schemaName}`);
  });
}
