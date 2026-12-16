"""Structural validation tests for the orchestrator skill."""

import re
from pathlib import Path

import frontmatter
import yaml

from tests.contracts.markdown import extract_headings

PROJECT_ROOT = Path(__file__).parent.parent.parent
SKILLS_DIR = PROJECT_ROOT / "skills"
ORCHESTRATOR_SKILL = SKILLS_DIR / "coding" / "SKILL.md"
SKILL_CONFIG = PROJECT_ROOT / "contracts" / "skill-config.yaml"

# Maximum description length per Claude Code docs
MAX_DESCRIPTION_LENGTH = 1024


def load_skill_config():
    """Load skill configuration from YAML."""
    with open(SKILL_CONFIG) as f:
        return yaml.safe_load(f)


def test_orchestrator_skill_exists():
    """The orchestrator skill must exist at skills/coding/SKILL.md."""
    assert ORCHESTRATOR_SKILL.exists(), f"Orchestrator skill not found at {ORCHESTRATOR_SKILL}"


def test_orchestrator_has_required_frontmatter():
    """Orchestrator skill must have name and description in frontmatter."""
    post = frontmatter.load(ORCHESTRATOR_SKILL)

    # Name must be exactly "coding"
    assert post.metadata.get("name") == "coding", (
        f"Expected name 'coding', got '{post.metadata.get('name')}'"
    )

    # Description must be a non-empty string within max length
    description = post.metadata.get("description")
    assert isinstance(description, str), "description must be a string"
    assert description.strip(), "description cannot be empty"
    assert len(description) <= MAX_DESCRIPTION_LENGTH, (
        f"description exceeds {MAX_DESCRIPTION_LENGTH} characters"
    )


def test_orchestrator_has_required_sections_in_order():
    """Orchestrator skill must have required sections in order per skill-config.yaml."""
    config = load_skill_config()
    required_sections = config["skills"]["coding"]["sections"]

    content = ORCHESTRATOR_SKILL.read_text()
    headings = extract_headings(content)
    heading_texts = [h["text"] for h in headings]

    last_index = -1
    for section in required_sections:
        # Extract just the heading text (without ##)
        expected_heading = section["heading"].lstrip("# ").strip()

        assert expected_heading in heading_texts, (
            f"Missing required section: '{section['heading']}'"
        )

        index = heading_texts.index(expected_heading)
        assert index > last_index, f"Section '{section['heading']}' is out of order"
        last_index = index


def test_sections_requiring_python_code_block():
    """No skill section may demand a Python code block: orchestrators are prose only."""
    config = load_skill_config()

    flagged = []
    for name, skill in config["skills"].items():
        for section in skill.get("sections", []):
            if "requires_python_code_block" in section:
                flagged.append(f"{name}: {section['heading']}")

    assert not flagged, f"requires_python_code_block must be dropped from: {flagged}"


def extract_section(content: str, section_heading: str) -> str | None:
    """Extract the body of a level-2 section."""
    pattern = rf"## {re.escape(section_heading)}\s*(.*?)(?=\n## |\Z)"
    match = re.search(pattern, content, re.DOTALL)
    if not match:
        return None

    return match.group(1).strip()


def test_workflow_pseudocode_is_valid_python():
    """The Workflow section of each orchestrator is non-empty prose, with no code fence."""
    config = load_skill_config()

    for name in ("coding", "planning", "designing-ux"):
        sections = config["skills"][name]["sections"]
        assert any(s["heading"] == "## Workflow" for s in sections), (
            f"{name}: contract has no ## Workflow section"
        )
        content = (SKILLS_DIR / name / "SKILL.md").read_text()

        body = extract_section(content, "Workflow")

        assert body, f"{name}: ## Workflow section is missing or empty"
        assert "```" not in body, f"{name}: ## Workflow section still holds a code fence"
