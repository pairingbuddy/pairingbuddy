"""Tests that agent inline schemas match canonical schema files.

Agents document their input/output schemas inline. These must match the
canonical schemas in contracts/schemas/ - property names, structure,
and enum values must be consistent to prevent drift.
"""

import json
import re
from pathlib import Path

import pytest
import yaml

PROJECT_ROOT = Path(__file__).parent.parent.parent
AGENTS_DIR = PROJECT_ROOT / "agents"
CONTRACTS_DIR = PROJECT_ROOT / "contracts"
SCHEMAS_DIR = CONTRACTS_DIR / "schemas"


def load_agent_config():
    """Load agent configuration from YAML."""
    config_path = CONTRACTS_DIR / "agent-config.yaml"
    with open(config_path) as f:
        return yaml.safe_load(f)


def extract_json_from_section(content: str, section_name: str) -> dict | None:
    """Extract JSON block from a markdown section."""
    # Find the section
    section_pattern = rf"^## {section_name}\s*$"
    section_match = re.search(section_pattern, content, re.MULTILINE)
    if not section_match:
        return None

    # Find content after section header until next ## heading
    section_start = section_match.end()
    next_section = re.search(r"^## ", content[section_start:], re.MULTILINE)
    if next_section:
        section_content = content[section_start : section_start + next_section.start()]
    else:
        section_content = content[section_start:]

    # Extract ALL JSON from code blocks (agents may document multiple inputs)
    json_pattern = r"```json\s*\n(.*?)\n```"
    json_matches = re.findall(json_pattern, section_content, re.DOTALL)
    if not json_matches:
        return None

    # Parse each JSON block and return list of schemas
    schemas = []
    for json_text in json_matches:
        parsed = parse_simplified_schema(json_text)
        if parsed:
            schemas.append(parsed)

    return schemas if schemas else None


def parse_simplified_schema(json_text: str) -> dict:
    """Parse the simplified schema format used in agents.

    Agent schemas use format like:
    {
      "property": "string (description)",
      "nested": { ... }
    }

    We extract the structure (property names and nesting) for comparison.
    """
    # Replace type annotations with valid JSON strings for parsing
    # "string (description)" -> "string"
    # "integer (description)" -> 0
    # "array of strings" -> []
    cleaned = re.sub(r'"string[^"]*"', '"__string__"', json_text)
    cleaned = re.sub(r'"integer[^"]*"', "0", cleaned)
    cleaned = re.sub(r'"\[array[^"]*\]"', "[]", cleaned)
    # Handle "type | type | type" enum patterns
    cleaned = re.sub(r'"[a-z_]+(\s*\|\s*[a-z_]+)+"', '"__enum__"', cleaned)

    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        # If parsing fails, return empty dict
        return {}


def extract_property_names(obj: dict, prefix: str = "") -> set:
    """Recursively extract all property names from a schema structure."""
    names = set()
    if isinstance(obj, dict):
        for key, value in obj.items():
            # Normalize dynamic key patterns (e.g., <runner_id> -> <key>)
            if key.startswith("<") and key.endswith(">"):
                key = "<key>"
            full_name = f"{prefix}.{key}" if prefix else key
            names.add(full_name)
            if isinstance(value, dict):
                names.update(extract_property_names(value, full_name))
            elif isinstance(value, list) and value and isinstance(value[0], dict):
                names.update(extract_property_names(value[0], f"{full_name}[]"))
    return names


def get_canonical_properties(schema_path: Path) -> set:
    """Extract property names from a canonical JSON Schema file."""
    with open(schema_path) as f:
        schema = json.load(f)

    return extract_properties_from_json_schema(schema)


def extract_properties_from_json_schema(schema: dict, prefix: str = "") -> set:
    """Extract property names from JSON Schema format."""
    names = set()

    if "properties" in schema:
        for prop_name, prop_schema in schema["properties"].items():
            full_name = f"{prefix}.{prop_name}" if prefix else prop_name
            names.add(full_name)

            if prop_schema.get("type") == "object":
                # Handle additionalProperties for dynamic keys
                if "additionalProperties" in prop_schema:
                    add_props = prop_schema["additionalProperties"]
                    if isinstance(add_props, dict) and add_props.get("type") == "object":
                        # Use wildcard <key> to represent dynamic keys
                        # Add the <key> level itself, then its nested properties
                        names.add(f"{full_name}.<key>")
                        names.update(
                            extract_properties_from_json_schema(add_props, f"{full_name}.<key>")
                        )
                else:
                    names.update(extract_properties_from_json_schema(prop_schema, full_name))
            elif prop_schema.get("type") == "array" and "items" in prop_schema:
                items = prop_schema["items"]
                if items.get("type") == "object":
                    names.update(extract_properties_from_json_schema(items, f"{full_name}[]"))

    return names


def normalize_dynamic_keys(props: set) -> set:
    """Normalize dynamic key patterns to <key> for comparison.

    Agent docs may use descriptive names like <runner_id> or <config_name>
    which should match the canonical <key> from additionalProperties.
    """
    import re

    normalized = set()
    for prop in props:
        # Replace any <word> pattern with <key>
        normalized.add(re.sub(r"<\w+>", "<key>", prop))
    return normalized


def extract_enums_from_json_schema(schema: dict, prefix: str = "") -> dict:
    """Extract enum values from JSON Schema format.

    Returns dict mapping property paths to their enum values.
    E.g., {"priority_issues[].change_level": ["domain", "strategic", "tactical"]}
    """
    enums = {}

    if "properties" in schema:
        for prop_name, prop_schema in schema["properties"].items():
            full_name = f"{prefix}.{prop_name}" if prefix else prop_name

            # Check if this property has an enum
            if "enum" in prop_schema:
                enums[full_name] = set(prop_schema["enum"])

            # Recurse into nested objects
            if prop_schema.get("type") == "object":
                if "additionalProperties" in prop_schema:
                    add_props = prop_schema["additionalProperties"]
                    if isinstance(add_props, dict) and add_props.get("type") == "object":
                        enums.update(
                            extract_enums_from_json_schema(add_props, f"{full_name}.<key>")
                        )
                else:
                    enums.update(extract_enums_from_json_schema(prop_schema, full_name))
            elif prop_schema.get("type") == "array" and "items" in prop_schema:
                items = prop_schema["items"]
                if items.get("type") == "object":
                    enums.update(extract_enums_from_json_schema(items, f"{full_name}[]"))

    return enums


def extract_enums_from_agent_schema(json_text: str) -> dict:
    """Extract enum values from agent's simplified schema format.

    Agent schemas use format like:
    "change_level": "domain | strategic | tactical"

    Returns dict mapping property paths to their enum values.
    """
    enums = {}

    # Find all enum patterns: "property_name": "value1 | value2 | value3"
    # This regex finds the property name and the pipe-separated values
    enum_pattern = r'"([^"]+)":\s*"([a-z_]+(?:\s*\|\s*[a-z_]+)+)"'

    for match in re.finditer(enum_pattern, json_text):
        prop_name = match.group(1)
        enum_str = match.group(2)
        # Parse "value1 | value2 | value3" into set of values
        values = {v.strip() for v in enum_str.split("|")}
        enums[prop_name] = values

    return enums


def extract_all_enums_from_section(content: str, section_name: str) -> dict:
    """Extract all enums from JSON blocks in a markdown section."""
    # Find the section
    section_pattern = rf"^## {section_name}\s*$"
    section_match = re.search(section_pattern, content, re.MULTILINE)
    if not section_match:
        return {}

    # Find content after section header until next ## heading
    section_start = section_match.end()
    next_section = re.search(r"^## ", content[section_start:], re.MULTILINE)
    if next_section:
        section_content = content[section_start : section_start + next_section.start()]
    else:
        section_content = content[section_start:]

    # Extract ALL JSON from code blocks
    json_pattern = r"```json\s*\n(.*?)\n```"
    json_matches = re.findall(json_pattern, section_content, re.DOTALL)

    # Collect enums from all JSON blocks
    all_enums = {}
    for json_text in json_matches:
        all_enums.update(extract_enums_from_agent_schema(json_text))

    return all_enums


def get_canonical_enums(schema_path: Path) -> dict:
    """Extract enum values from a canonical JSON Schema file."""
    with open(schema_path) as f:
        schema = json.load(f)

    return extract_enums_from_json_schema(schema)


# Get all agents from config
config = load_agent_config()
AGENTS = list(config["agents"].keys())


def get_agent_input_refs():
    """Get list of (agent_name, input_name, schema_name) tuples for parameterization."""
    config = load_agent_config()
    refs = []
    for agent_name, agent_config in config["agents"].items():
        inputs = agent_config.get("inputs", {})
        for input_name, input_def in inputs.items():
            refs.append((agent_name, input_name, input_def["schema"]))
    return refs


@pytest.mark.parametrize("agent_name,input_name,schema_file", get_agent_input_refs())
def test_agent_input_schema_matches_canonical(agent_name, input_name, schema_file):
    """Test that agent's Input section contains properties from canonical schema."""
    # Read agent file
    agent_path = AGENTS_DIR / f"{agent_name}.md"
    if not agent_path.exists():
        pytest.skip(f"Agent file {agent_path} does not exist")

    with open(agent_path) as f:
        agent_content = f.read()

    # Extract properties from agent's Input section (may have multiple JSON blocks)
    agent_schemas = extract_json_from_section(agent_content, "Input")
    if not agent_schemas:
        pytest.fail(f"Could not extract JSON from Input section of {agent_name}")

    # Collect properties from all documented schemas
    agent_props = set()
    for schema in agent_schemas:
        agent_props.update(normalize_dynamic_keys(extract_property_names(schema)))

    # Get properties from canonical schema (already uses <key> for dynamic keys)
    canonical_path = SCHEMAS_DIR / schema_file
    canonical_props = get_canonical_properties(canonical_path)

    # Check that canonical properties are present in agent's documented schema
    missing_in_agent = canonical_props - agent_props
    if missing_in_agent:
        pytest.fail(
            f"Schema drift detected in {agent_name} Input section for {input_name}:\n"
            f"  Missing from agent: {missing_in_agent}\n"
            f"  Canonical schema: {schema_file}"
        )


def get_agent_output_refs():
    """Get list of (agent_name, output_name, schema_name) tuples for parameterization."""
    config = load_agent_config()
    refs = []
    for agent_name, agent_config in config["agents"].items():
        outputs = agent_config.get("outputs", {})
        for output_name, output_def in outputs.items():
            refs.append((agent_name, output_name, output_def["schema"]))
    return refs


@pytest.mark.parametrize("agent_name,output_name,schema_file", get_agent_output_refs())
def test_agent_output_schema_matches_canonical(agent_name, output_name, schema_file):
    """Test that agent's Output section contains properties from canonical schema."""
    # Read agent file
    agent_path = AGENTS_DIR / f"{agent_name}.md"
    if not agent_path.exists():
        pytest.skip(f"Agent file {agent_path} does not exist")

    with open(agent_path) as f:
        agent_content = f.read()

    # Extract properties from agent's Output section (may have multiple JSON blocks)
    agent_schemas = extract_json_from_section(agent_content, "Output")
    if not agent_schemas:
        pytest.fail(f"Could not extract JSON from Output section of {agent_name}")

    # Collect properties from all documented schemas
    agent_props = set()
    for schema in agent_schemas:
        agent_props.update(normalize_dynamic_keys(extract_property_names(schema)))

    # Get properties from canonical schema (already uses <key> for dynamic keys)
    canonical_path = SCHEMAS_DIR / schema_file
    canonical_props = get_canonical_properties(canonical_path)

    # Check that canonical properties are present in agent's documented schema
    missing_in_agent = canonical_props - agent_props
    if missing_in_agent:
        pytest.fail(
            f"Schema drift detected in {agent_name} Output section for {output_name}:\n"
            f"  Missing from agent: {missing_in_agent}\n"
            f"  Canonical schema: {schema_file}"
        )


@pytest.mark.parametrize("agent_name", AGENTS)
def test_agent_has_file_creation_restrictions_section(agent_name):
    """Test that agent has a File Creation Restrictions section."""
    agent_path = AGENTS_DIR / f"{agent_name}.md"
    assert agent_path.exists(), f"Agent file {agent_path} does not exist"

    with open(agent_path) as f:
        agent_content = f.read()

    assert "### File Creation Restrictions" in agent_content, (
        f"Agent {agent_name} is missing '### File Creation Restrictions' section"
    )


@pytest.mark.parametrize("agent_name", AGENTS)
def test_agent_file_creation_restrictions_mentions_output_files(agent_name):
    """Test that File Creation Restrictions mentions all configured output files."""
    agent_config = config["agents"][agent_name]
    outputs = agent_config.get("outputs", {})

    assert outputs, f"Agent {agent_name} must have outputs configured"

    agent_path = AGENTS_DIR / f"{agent_name}.md"
    assert agent_path.exists(), f"Agent file {agent_path} does not exist"

    with open(agent_path) as f:
        agent_content = f.read()

    # Extract the File Creation Restrictions section
    section_pattern = r"### File Creation Restrictions\s*\n(.*?)(?=\n##|\n\*\*Do NOT|\Z)"
    match = re.search(section_pattern, agent_content, re.DOTALL)
    assert match, f"Agent {agent_name} is missing '### File Creation Restrictions' section"

    restrictions_content = match.group(1)

    # Check each output file is mentioned
    for output_name, output_def in outputs.items():
        if output_def.get("return_only"):
            continue
        output_file = output_def["file"]
        assert output_file in restrictions_content, (
            f"Agent {agent_name} File Creation Restrictions does not mention "
            f"configured output file '{output_file}' for output '{output_name}'"
        )


@pytest.mark.parametrize("agent_name,output_name,_schema_file", get_agent_output_refs())
def test_return_only_output_declares_no_file(agent_name, output_name, _schema_file):
    """A return-only output is captured by the tap, so the contract must name no file for it."""
    output_def = config["agents"][agent_name]["outputs"][output_name]

    assert output_def.get("return_only") or "file" in output_def, (
        f"Output {output_name} of {agent_name} needs a file or return_only: true"
    )
    assert not (output_def.get("return_only") and "file" in output_def), (
        f"Return-only output {output_name} of {agent_name} must not declare a file"
    )


def test_apply_config_change_output_is_return_only():
    """The agent writes nothing, so neither the contract nor the agent names a result file."""
    output = config["agents"]["apply-config-change"]["outputs"]["config_change_result"]
    agent_content = (AGENTS_DIR / "apply-config-change.md").read_text()

    assert output.get("return_only") is True
    assert "config-change-result.json" not in agent_content


def test_update_documentation_keeps_its_legacy_files_and_gains_a_return():
    """Under the one input rule a prompt with no paths still gets the legacy flat files."""
    agent = config["agents"]["update-documentation"]

    for name, file in [
        ("files_changed", ".pairingbuddy/files-changed.json"),
        ("doc_config", ".pairingbuddy/doc-config.json"),
        ("task", ".pairingbuddy/task.json"),
    ]:
        assert agent["inputs"][name]["file"] == file
    assert agent["outputs"]["docs_updated"]["file"] == ".pairingbuddy/docs-updated.json"
    assert agent["outputs"]["update_documentation_result"].get("return_only") is True


def test_update_documentation_states_the_one_input_rule():
    content = (AGENTS_DIR / "update-documentation.md").read_text()

    assert "With no `<paths>` block" in content, "the legacy branch must stay stated"
    assert "With a `<paths>` block" in content
    assert "pb_key" in content.split("## Output")[-1]


def test_update_documentation_with_paths_never_waits_for_a_human():
    """A subagent has no AskUserQuestion, so a stage's docs step must not depend on it."""
    content = (AGENTS_DIR / "update-documentation.md").read_text()

    assert "With a `<paths>` block: skip Step 3" in content


def test_runner_runs_a_list_of_commands_and_stops_at_the_first_failure():
    content = (AGENTS_DIR / "runner.md").read_text()

    assert "`<commands>`" in content
    assert "stop at the first one that exits non-zero" in content
    assert "<command>`" not in content


@pytest.mark.parametrize("agent_name", ["lens", "refuter"])
def test_reviewer_reads_each_changed_file_in_full(agent_name):
    """A diff hunk hides the code around a change, so a reviewer reads changed files whole."""
    content = (AGENTS_DIR / f"{agent_name}.md").read_text()

    assert "read each changed file in full" in content.split("## Instructions")[-1]


def test_scenarios_agent_reads_the_code_the_task_builds_on_before_writing_expected_values():
    """A scenario said line totals 20 and 4; cart.py adds VAT and the task said 25.0 plus 5.0."""
    content = (AGENTS_DIR / "enumerate-scenarios-and-test-cases.md").read_text()
    instructions = content.split("## Instructions")[-1]

    assert "read the existing code the task builds on" in instructions
    assert "never restate a number that contradicts the task text" in instructions


def test_scenarios_agent_puts_live_or_paid_criteria_in_final_checks_never_in_tests():
    """Task 114 planned a test that passed only once live smoke results existed: no code could."""
    content = (AGENTS_DIR / "enumerate-scenarios-and-test-cases.md").read_text()
    instructions = content.split("## Instructions")[-1]
    result_schema = SCHEMAS_DIR / "enumerate-scenarios-and-test-cases-result.schema.json"
    schema = json.loads(result_schema.read_text())

    assert "final_checks" in schema["properties"]
    assert "final_checks" not in schema["required"]
    assert "never a test case" in instructions
    assert "final_checks" in instructions


def test_refuter_never_knocks_down_a_factual_mismatch_as_not_a_real_problem():
    """A refuter called a scenario's wrong line totals "not a real problem"."""
    content = (AGENTS_DIR / "refuter.md").read_text()
    instructions = content.split("## Instructions")[-1]

    assert "factual mismatch" in instructions
    assert "never refute it as not a real problem" in instructions


@pytest.mark.parametrize("agent_name,input_name,schema_file", get_agent_input_refs())
def test_agent_input_enum_values_match_canonical(agent_name, input_name, schema_file):
    """Test that enum values in agent's Input section match canonical schema."""
    agent_path = AGENTS_DIR / f"{agent_name}.md"
    if not agent_path.exists():
        pytest.skip(f"Agent file {agent_path} does not exist")

    with open(agent_path) as f:
        agent_content = f.read()

    # Get enums from canonical schema
    canonical_path = SCHEMAS_DIR / schema_file
    canonical_enums = get_canonical_enums(canonical_path)

    if not canonical_enums:
        pytest.skip(f"No enums in canonical schema {schema_file}")

    # Get enums from agent's Input section
    agent_enums = extract_all_enums_from_section(agent_content, "Input")

    # For each canonical enum, check if agent documents it with matching values
    for canonical_prop, canonical_values in canonical_enums.items():
        # Extract just the property name (last segment of path)
        prop_name = canonical_prop.split(".")[-1].rstrip("[]")

        if prop_name in agent_enums:
            agent_values = agent_enums[prop_name]
            if agent_values != canonical_values:
                pytest.fail(
                    f"Enum value mismatch in {agent_name} Input for '{prop_name}':\n"
                    f"  Agent has: {sorted(agent_values)}\n"
                    f"  Canonical has: {sorted(canonical_values)}\n"
                    f"  Missing in agent: {sorted(canonical_values - agent_values)}\n"
                    f"  Extra in agent: {sorted(agent_values - canonical_values)}"
                )


@pytest.mark.parametrize("agent_name,output_name,schema_file", get_agent_output_refs())
def test_agent_output_enum_values_match_canonical(agent_name, output_name, schema_file):
    """Test that enum values in agent's Output section match canonical schema."""
    agent_path = AGENTS_DIR / f"{agent_name}.md"
    if not agent_path.exists():
        pytest.skip(f"Agent file {agent_path} does not exist")

    with open(agent_path) as f:
        agent_content = f.read()

    # Get enums from canonical schema
    canonical_path = SCHEMAS_DIR / schema_file
    canonical_enums = get_canonical_enums(canonical_path)

    if not canonical_enums:
        pytest.skip(f"No enums in canonical schema {schema_file}")

    # Get enums from agent's Output section
    agent_enums = extract_all_enums_from_section(agent_content, "Output")

    # For each canonical enum, check if agent documents it with matching values
    for canonical_prop, canonical_values in canonical_enums.items():
        # Extract just the property name (last segment of path)
        prop_name = canonical_prop.split(".")[-1].rstrip("[]")

        if prop_name in agent_enums:
            agent_values = agent_enums[prop_name]
            if agent_values != canonical_values:
                pytest.fail(
                    f"Enum value mismatch in {agent_name} Output for '{prop_name}':\n"
                    f"  Agent has: {sorted(agent_values)}\n"
                    f"  Canonical has: {sorted(canonical_values)}\n"
                    f"  Missing in agent: {sorted(canonical_values - agent_values)}\n"
                    f"  Extra in agent: {sorted(agent_values - canonical_values)}"
                )


def test_scenarios_agent_names_a_bug_fix_family_or_why_there_is_none():
    """A bug fix is fixed twice: the reported case and every place the same mechanism fails."""
    content = (AGENTS_DIR / "enumerate-scenarios-and-test-cases.md").read_text()
    instructions = content.split("## Instructions")[-1]
    result_schema = SCHEMAS_DIR / "enumerate-scenarios-and-test-cases-result.schema.json"
    schema = json.loads(result_schema.read_text())

    member = schema["properties"]["family"]["items"]
    assert sorted(member["required"]) == ["site", "test_case_ids", "why"]
    assert "family_none_reason" in schema["properties"]
    assert "family" not in schema["required"]
    assert "same mechanism" in instructions
    assert "family_none_reason" in instructions


def test_pr_drafter_names_a_bug_fixs_family_from_the_task_record():
    """A bug fix's pull request says where else the same bug was tested, or why nowhere."""
    content = (AGENTS_DIR / "draft-pull-request.md").read_text()

    assert "`family`" in content
    assert "where else the same bug was tested" in content


def test_design_ux_agent_docs_return_is_not_an_extra():
    """With a paths block the design agents return the result and write no file, not also a file."""
    for agent_name in [
        "design-ux-visual-builder",
        "design-ux-explorer",
        "design-ux-gallery-generator",
    ]:
        content = (AGENTS_DIR / f"{agent_name}.md").read_text().lower()

        assert "also return the result" not in content, (
            f"{agent_name} still says the return is made 'also', beside an output file"
        )
        assert "write no output file" in content, (
            f"{agent_name} does not say a run with a paths block writes no output file"
        )


def test_design_ux_agent_docs_keep_legacy_files_without_paths():
    """With no paths block the design agents still write their legacy files."""
    legacy_files = {
        "design-ux-visual-builder": "config.json",
        "design-ux-explorer": "domain-spec.json",
        "design-ux-gallery-generator": "gallery-output.json",
    }
    for agent_name, legacy_file in legacy_files.items():
        content = (AGENTS_DIR / f"{agent_name}.md").read_text()
        output_section = content.split("\n## Output", 1)[1]

        assert "With no `<paths>` block" in content, (
            f"{agent_name} does not describe a run with no paths block"
        )
        assert legacy_file in output_section, (
            f"{agent_name} Output section no longer names its legacy file {legacy_file}"
        )


def test_design_ux_agent_docs_return_fields_match_schema():
    """The design agent docs list the result schema's required fields for the return."""
    schema = json.loads((SCHEMAS_DIR / "design-ux-result.schema.json").read_text())
    required = set(schema["required"])
    marker = "With a `<paths>` block, return the result as your StructuredOutput"
    for agent_name in [
        "design-ux-visual-builder",
        "design-ux-explorer",
        "design-ux-gallery-generator",
    ]:
        content = (AGENTS_DIR / f"{agent_name}.md").read_text()

        assert marker in content, f"{agent_name} has no return paragraph for a paths block"
        after_marker = content.split(marker, 1)[1]
        block = re.search(r"```json\n(.*?)\n```", after_marker, re.DOTALL)
        assert block, f"{agent_name} lists no JSON fields after its return paragraph"
        listed = set(re.findall(r'^\s*"(\w+)":', block.group(1), re.MULTILINE))

        assert listed == required, (
            f"{agent_name} lists return fields {sorted(listed)}, schema requires {sorted(required)}"
        )


def test_design_ux_agent_docs_restrictions_consistent_with_return_only():
    """No design agent doc demands a return-only result file or names one."""
    section_pattern = r"### File Creation Restrictions\s*\n(.*?)(?=\n##|\n\*\*Do NOT|\Z)"
    for agent_name in [
        "design-ux-visual-builder",
        "design-ux-explorer",
        "design-ux-gallery-generator",
    ]:
        content = (AGENTS_DIR / f"{agent_name}.md").read_text()
        match = re.search(section_pattern, content, re.DOTALL)
        assert match, f"{agent_name} is missing its File Creation Restrictions section"
        restrictions = match.group(1)

        assert "design-ux-result" not in content, f"{agent_name} names a design-ux-result file"
        assert "`<paths>` block" in restrictions, (
            f"{agent_name} File Creation Restrictions does not say what a run with a "
            f"paths block writes"
        )
        assert "write no output file" in restrictions.lower(), (
            f"{agent_name} File Creation Restrictions still demands output files "
            f"for a run with a paths block"
        )
        for output_name, output_def in config["agents"][agent_name]["outputs"].items():
            if output_def.get("return_only"):
                continue
            assert Path(output_def["file"]).name in restrictions, (
                f"{agent_name} File Creation Restrictions does not name the legacy file "
                f"of output '{output_name}'"
            )


def test_claude_md_schema_count_matches_folder():
    """Both schema counts in CLAUDE.md equal the number of schema files in contracts/schemas."""
    actual = len(list(SCHEMAS_DIR.glob("*.schema.json")))
    text = (PROJECT_ROOT / "CLAUDE.md").read_text()

    stated = [int(n) for n in re.findall(r"\((\d+) (?:schemas|total)\)", text)]

    assert len(stated) == 2, f"CLAUDE.md states the schema count {len(stated)} times, expected 2"
    assert stated == [actual, actual], (
        f"CLAUDE.md states schema counts {stated} but contracts/schemas has {actual} files"
    )


def test_architecture_md_schema_count_matches_folder():
    """The schema count in the ARCHITECTURE.md project tree equals the number of schema files."""
    actual = len(list(SCHEMAS_DIR.glob("*.schema.json")))
    text = (PROJECT_ROOT / "ARCHITECTURE.md").read_text()

    stated = [int(n) for n in re.findall(r"schemas/ .*\((\d+) total\)", text)]

    assert len(stated) == 1, (
        f"ARCHITECTURE.md project tree states the schema count {len(stated)} times, expected 1"
    )
    assert stated == [actual], (
        f"ARCHITECTURE.md project tree states schema count {stated} "
        f"but contracts/schemas has {actual} files"
    )


def test_gallery_generator_entry_has_no_also_writes_comment():
    """The gallery-generator entry has no stray artifacts comment and keeps its outputs."""
    raw = (CONTRACTS_DIR / "agent-config.yaml").read_text()
    entry_text = re.search(
        r"^  design-ux-gallery-generator:\n(.*?)(?=^  [\w-]+:\n|\Z)", raw, re.S | re.M
    ).group(1)

    entry = load_agent_config()["agents"]["design-ux-gallery-generator"]

    assert "Also writes artifacts to {output_path}/index.html" not in entry_text, (
        "the design-ux-gallery-generator entry still has the 'Also writes artifacts' comment"
    )
    assert {"gallery_output", "design_ux_result"} <= set(entry["outputs"])
    assert entry["sections"], "the design-ux-gallery-generator entry lost its sections"
