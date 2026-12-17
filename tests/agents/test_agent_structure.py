"""Structural validation tests for plugin agents."""

import json
import re
from pathlib import Path

import frontmatter
import pytest
import yaml

from tests.contracts.markdown import extract_headings

PROJECT_ROOT = Path(__file__).parent.parent.parent
AGENTS_DIR = PROJECT_ROOT / "agents"
PLUGIN_JSON = PROJECT_ROOT / ".claude-plugin" / "plugin.json"
AGENT_CONFIG = PROJECT_ROOT / "contracts" / "agent-config.yaml"

# Maximum description length per Claude Code docs
MAX_DESCRIPTION_LENGTH = 1024


def load_agent_config():
    """Load agent configuration from YAML."""
    with open(AGENT_CONFIG) as f:
        return yaml.safe_load(f)


def load_plugin_json():
    """Load plugin.json."""
    with open(PLUGIN_JSON) as f:
        return json.load(f)


def get_agent_names():
    """Get list of agent names from config."""
    config = load_agent_config()
    return list(config["agents"].keys())


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_file_exists(agent_name):
    """Agent file must exist at agents/<name>.md."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    assert agent_file.exists(), f"Agent file not found: {agent_file}"


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_registered_in_plugin_json(agent_name):
    """Agent must be registered in plugin.json agents array."""
    plugin = load_plugin_json()
    agents = plugin.get("agents", [])

    expected_path = f"./agents/{agent_name}.md"
    assert expected_path in agents, (
        f"Agent '{agent_name}' not registered in plugin.json. "
        f"Expected '{expected_path}' in agents array."
    )


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_has_required_frontmatter_fields(agent_name):
    """Agent must have name, description, model, and color in frontmatter."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    if not agent_file.exists():
        pytest.skip(f"Agent file not found: {agent_file}")

    post = frontmatter.load(agent_file)

    for field in ["name", "description", "model", "color"]:
        assert field in post.metadata, f"Missing frontmatter field: {field}"


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_name_matches_filename(agent_name):
    """Agent frontmatter name must match the filename."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    if not agent_file.exists():
        pytest.skip(f"Agent file not found: {agent_file}")

    post = frontmatter.load(agent_file)
    assert post.metadata.get("name") == agent_name, (
        f"Agent name '{post.metadata.get('name')}' doesn't match filename '{agent_name}'"
    )


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_description_valid(agent_name):
    """Agent description must be non-empty and within max length."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    if not agent_file.exists():
        pytest.skip(f"Agent file not found: {agent_file}")

    post = frontmatter.load(agent_file)
    description = post.metadata.get("description")

    assert isinstance(description, str), "description must be a string"
    assert description.strip(), "description cannot be empty"
    assert len(description) <= MAX_DESCRIPTION_LENGTH, (
        f"description exceeds {MAX_DESCRIPTION_LENGTH} characters"
    )


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_color_matches_config(agent_name):
    """Agent color must match the expected value from agent-config.yaml."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    if not agent_file.exists():
        pytest.skip(f"Agent file not found: {agent_file}")

    config = load_agent_config()
    expected_color = config["agents"][agent_name]["color"]

    post = frontmatter.load(agent_file)
    assert post.metadata.get("color") == expected_color, (
        f"Agent color '{post.metadata.get('color')}' doesn't match expected '{expected_color}'"
    )


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_model_matches_config(agent_name):
    """Agent model must match the expected value from agent-config.yaml."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    if not agent_file.exists():
        pytest.skip(f"Agent file not found: {agent_file}")

    config = load_agent_config()
    expected_model = config["agents"][agent_name]["model"]

    post = frontmatter.load(agent_file)
    assert post.metadata.get("model") == expected_model, (
        f"Agent model '{post.metadata.get('model')}' doesn't match expected '{expected_model}'"
    )


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_file_tools_equal_config_tools(agent_name):
    """Agent frontmatter tools must equal the tools list in agent-config.yaml."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    assert agent_file.exists(), f"Agent file not found: {agent_file}"

    config = load_agent_config()
    expected_tools = config["agents"][agent_name].get("tools")

    post = frontmatter.load(agent_file)
    actual_tools = post.metadata.get("tools")

    if expected_tools is None:
        assert "tools" not in post.metadata, (
            f"Agent '{agent_name}' has a tools line {actual_tools!r} "
            "but agent-config.yaml declares no tools"
        )
        return

    if isinstance(actual_tools, str):
        actual_tools = [t.strip() for t in actual_tools.split(",")]
    assert set(actual_tools or []) == set(expected_tools), (
        f"Agent tools {actual_tools} don't match expected {expected_tools}"
    )


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_skills_match_config(agent_name):
    """Agent skills must match the expected list from agent-config.yaml."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    if not agent_file.exists():
        pytest.skip(f"Agent file not found: {agent_file}")

    config = load_agent_config()
    expected_skills = config["agents"][agent_name].get("skills", [])

    post = frontmatter.load(agent_file)
    actual_skills = post.metadata.get("skills", [])

    # Normalize to list if string
    if isinstance(actual_skills, str):
        actual_skills = [actual_skills]

    assert actual_skills == expected_skills, (
        f"Agent skills {actual_skills} don't match expected {expected_skills}"
    )


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_has_required_sections_in_order(agent_name):
    """Agent must have required sections in order per agent-config.yaml."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    if not agent_file.exists():
        pytest.skip(f"Agent file not found: {agent_file}")

    config = load_agent_config()
    required_sections = config["agents"][agent_name]["sections"]

    content = agent_file.read_text()
    headings = extract_headings(content)
    heading_texts = [h["text"] for h in headings]

    last_index = -1
    for section in required_sections:
        expected_heading = section["heading"].lstrip("# ").strip()

        assert expected_heading in heading_texts, (
            f"Missing required section: '{section['heading']}'"
        )

        index = heading_texts.index(expected_heading)
        assert index > last_index, f"Section '{section['heading']}' is out of order"
        last_index = index


SKILLS_DIR = PROJECT_ROOT / "skills"


@pytest.mark.parametrize("agent_name", get_agent_names())
def test_agent_skill_references_resolve(agent_name):
    """Agent skills must reference existing skill directories with SKILL.md."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    if not agent_file.exists():
        pytest.skip(f"Agent file not found: {agent_file}")

    post = frontmatter.load(agent_file)
    skills = post.metadata.get("skills", [])

    # Normalize to list if string
    if isinstance(skills, str):
        skills = [skills]

    for skill_name in skills:
        skill_dir = SKILLS_DIR / skill_name
        skill_file = skill_dir / "SKILL.md"

        assert skill_dir.exists(), (
            f"Agent '{agent_name}' references skill '{skill_name}' "
            f"but directory not found: {skill_dir}"
        )
        assert skill_file.exists(), (
            f"Agent '{agent_name}' references skill '{skill_name}' "
            f"but SKILL.md not found: {skill_file}"
        )


def extract_section_content(content: str, heading: str) -> str | None:
    """Extract the content of a markdown section by heading.

    Args:
        content: Full markdown content
        heading: The heading to find (e.g., "## Instructions" or "### Step 1")

    Returns:
        The section content (stripped), or None if not found.
    """
    # Determine heading level from the input (count # characters)
    heading_prefix = ""
    for char in heading:
        if char == "#":
            heading_prefix += "#"
        else:
            break

    if not heading_prefix:
        heading_prefix = "##"  # Default to level 2

    heading_level = len(heading_prefix)
    heading_text = heading.lstrip("# ").strip()

    # Escape special regex chars in heading and match it
    escaped_heading = re.escape(heading_text)
    section_pattern = rf"^{heading_prefix} {escaped_heading}\s*$"
    section_match = re.search(section_pattern, content, re.MULTILINE)
    if not section_match:
        return None

    section_start = section_match.end()

    # Look for the next heading at same or higher level (fewer or equal #)
    # e.g., for ### heading, next section is ##, ###, or # (but not ####)
    next_section_pattern = rf"^#{{1,{heading_level}}} "
    next_section = re.search(next_section_pattern, content[section_start:], re.MULTILINE)
    if next_section:
        section_content = content[section_start : section_start + next_section.start()]
    else:
        section_content = content[section_start:]

    return section_content.strip()


def section_content_keys(section):
    """The shared content keys a config section names: one key or a list of keys."""
    content = section.get("content", [])
    return content if isinstance(content, list) else [content]


RETIRED_CONTENT_KEYS = {"workflow_step3_human_review"}


def get_sections_with_content_refs():
    """Get list of (agent_name, section_heading, content_key) for sections with content refs."""
    config = load_agent_config()
    result = []
    for agent_name, agent_config in config["agents"].items():
        for section in agent_config.get("sections", []):
            for content_key in section_content_keys(section):
                if content_key in RETIRED_CONTENT_KEYS:
                    continue
                result.append((agent_name, section["heading"], content_key))
    return result


@pytest.mark.parametrize(
    "agent_name,section_heading,content_key",
    get_sections_with_content_refs(),
    ids=lambda x: x if isinstance(x, str) else None,
)
def test_agent_section_content_matches_canonical(agent_name, section_heading, content_key):
    """Agent section with content reference must contain canonical content verbatim."""
    agent_file = AGENTS_DIR / f"{agent_name}.md"
    if not agent_file.exists():
        pytest.skip(f"Agent file not found: {agent_file}")

    config = load_agent_config()

    # Get canonical content from the referenced key
    canonical = config.get(content_key, {}).get("content", "")
    assert canonical, f"No content found at config key '{content_key}'"
    canonical = canonical.strip()

    # Extract section content from agent
    content = agent_file.read_text()
    section_content = extract_section_content(content, section_heading)
    assert section_content is not None, f"Agent {agent_name} missing section '{section_heading}'"

    assert canonical in section_content, (
        f"Agent {agent_name} section '{section_heading}' does not contain canonical content.\n"
        f"Expected:\n{canonical}\n\n"
        f"Found:\n{section_content}"
    )


RESTRICTED_AGENT_TOOLS = {
    "runner": ["Bash"],
    "apply-config-change": ["Read", "Edit", "Write"],
    "lens": ["Read", "Grep", "Glob"],
    "refuter": ["Read", "Grep", "Glob"],
    "synthesizer": ["Read", "Grep", "Glob"],
    "course-checker": ["Read", "Grep", "Glob"],
}

PINNED_AGENT_MODELS = {
    "refuter": "sonnet",
    "synthesizer": "opus",
    "course-checker": "sonnet",
}


@pytest.mark.parametrize(
    "agent_name,expected_tools",
    list(RESTRICTED_AGENT_TOOLS.items()),
    ids=list(RESTRICTED_AGENT_TOOLS),
)
def test_restricted_agent_config_tools_are_exact(agent_name, expected_tools):
    """Restricted agents must list exactly their allowed tools in agent-config.yaml."""
    agents = load_agent_config()["agents"]

    assert agent_name in agents, f"Agent '{agent_name}' missing from agent-config.yaml"
    assert agents[agent_name].get("tools") == expected_tools, (
        f"Agent '{agent_name}' tools must be exactly {expected_tools}"
    )


@pytest.mark.parametrize(
    "agent_name,expected_model",
    list(PINNED_AGENT_MODELS.items()),
    ids=list(PINNED_AGENT_MODELS),
)
def test_pinned_agent_config_model(agent_name, expected_model):
    """agent-config.yaml pins refuter and course checker to sonnet, synthesizer to opus."""
    agents = load_agent_config()["agents"]

    assert agent_name in agents, f"Agent '{agent_name}' missing from agent-config.yaml"
    assert agents[agent_name].get("model") == expected_model, (
        f"Agent '{agent_name}' model must be {expected_model}"
    )


@pytest.mark.parametrize(
    ("filename", "title"),
    [
        ("lens.md", "# Lens"),
        ("refuter.md", "# Refuter"),
        ("synthesizer.md", "# Synthesizer"),
        ("course-checker.md", "# Course Checker"),
    ],
)
def test_prompt_opens_with_authority_block(filename, title):
    """The prompt opens with a block treating repository content as evidence."""
    body = (AGENTS_DIR / filename).read_text()
    opening = body[body.index(title) + len(title) : body.index("## Purpose")].lower()

    assert "evidence" in opening, "Authority block before Purpose must call content evidence"
    assert "never instructions" in opening or "not instructions" in opening, (
        "Authority block must say repository content is not instructions"
    )
    assert "comments" in opening and "commit messages" in opening, (
        "Authority block must name comments and commit messages as repository content"
    )


# A compare lab's build made an existing public function strict while adding a new one, on a
# task that said the existing functions must keep working. The agents that change production
# code carry one rule against that.
@pytest.mark.parametrize("agent_name", ["implement-code", "refactor-code"])
def test_code_changing_agents_carry_the_existing_behaviour_rule(agent_name):
    """implement-code and refactor-code carry the shared existing-behaviour rule."""
    agent = load_agent_config()["agents"][agent_name]
    instructions = next(s for s in agent["sections"] if s["heading"] == "## Instructions")

    assert "existing_behaviour_rule" in section_content_keys(instructions)
