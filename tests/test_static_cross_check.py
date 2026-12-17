"""Static cross-check of the agent references in the deterministic workflow.

stages.json, lenses.json and the workflow scripts name agents. Each name has to
exist in contracts/agent-config.yaml, as agents/<name>.md and in
.claude-plugin/plugin.json. No LLM calls: the check reads files only.
"""

import json
import re
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).parent.parent
STAGE_SCRIPT_DIR = ROOT / "workflows-src" / "stages"
BUNDLE_DIR = ROOT / "workflows"

# Names written as `pairingbuddy:<name>` that are skills, not agents.
SKILL_PREFIXED_NAMES = {"code"}
# `role: '<name>'` values in the script sources that are not agents: the fix
# role is resolved to the lens row's `fix` agent.
NON_AGENT_ROLES = {"fix"}
# A lens row names no fix agent with this value.
NO_FIX_AGENT = "none"

PREFIXED_REFERENCE = re.compile(r"pairingbuddy:([a-z][a-z-]*)")
ROLE_REFERENCE = re.compile(r"\brole\s*[:=]\s*'([a-z][a-z-]*)'")
ARTIFACT_EVIDENCE_PREFIX = "artifact:"


def stage_node_names(stages):
    return {
        node["name"] for task_type in stages["taskTypes"].values() for node in task_type["nodes"]
    }


def stage_agent_references(stages):
    """Agent names stages.json references, as a set."""
    names = set(stages["newPathAgents"])
    for task_type in stages["taskTypes"].values():
        for node in task_type["nodes"]:
            for evidence in node["evidence"]:
                if evidence.startswith(ARTIFACT_EVIDENCE_PREFIX):
                    names.add(evidence[len(ARTIFACT_EVIDENCE_PREFIX) :])
    return names


def lens_agent_references(lenses):
    """Agent names lenses.json references, as a set."""
    names = set()
    for row in lenses["rows"]:
        if row["fix"] != NO_FIX_AGENT:
            names.add(row["fix"])
        for agent in row.get("agents", []):
            names.add(agent["role"])
    return names


def script_agent_references(script_texts, skill_names):
    """Agent names the script texts reference, as a set.

    A reference is `pairingbuddy:<name>` or a `role: '<name>'` literal; skill
    names and the fix role are left out. Stage node names are not left out: a
    script that references an agent named like a stage is still checked.
    """
    names = set()
    for text in script_texts:
        names.update(PREFIXED_REFERENCE.findall(text))
        names.update(ROLE_REFERENCE.findall(text))
    return names - set(skill_names) - NON_AGENT_ROLES


def missing_agents(references, registry):
    """The referenced names the registry does not hold, sorted."""
    return sorted(set(references) - set(registry))


def _read_json(relative):
    return json.loads((ROOT / relative).read_text())


def _script_texts():
    sources = [
        *STAGE_SCRIPT_DIR.glob("*.mjs"),
        *(ROOT / "workflows-src" / "shared").glob("*.mjs"),
        *(ROOT / "shared-node").glob("*.mjs"),
        *BUNDLE_DIR.glob("*.js"),
    ]
    return [path.read_text() for path in sources]


REFERENCE_SOURCES = ("stages.json", "lenses.json", "scripts")
REGISTRY_NAMES = ("agent-config.yaml", "agents/<name>.md", "plugin.json")


@pytest.fixture(scope="module")
def stages():
    return _read_json("contracts/stages.json")


@pytest.fixture(scope="module")
def references(stages):
    return {
        "stages.json": stage_agent_references(stages),
        "lenses.json": lens_agent_references(_read_json("contracts/lenses.json")),
        "scripts": script_agent_references(_script_texts(), SKILL_PREFIXED_NAMES),
    }


@pytest.fixture(scope="module")
def registries():
    config = yaml.safe_load((ROOT / "contracts" / "agent-config.yaml").read_text())
    return {
        "agent-config.yaml": set(config["agents"]),
        "agents/<name>.md": {path.stem for path in (ROOT / "agents").glob("*.md")},
        "plugin.json": {
            Path(entry).stem for entry in _read_json(".claude-plugin/plugin.json")["agents"]
        },
    }


@pytest.mark.parametrize("registry_name", REGISTRY_NAMES)
@pytest.mark.parametrize("source", REFERENCE_SOURCES)
def test_every_referenced_agent_exists_in_registry(source, registry_name, references, registries):
    missing = missing_agents(references[source], registries[registry_name])

    assert missing == [], f"{source} references agents missing from {registry_name}"


@pytest.mark.parametrize("source", REFERENCE_SOURCES)
def test_each_source_references_at_least_one_agent(source, references):
    assert references[source], f"no agent reference found in {source}"


@pytest.mark.parametrize("script_dir, suffix", [(STAGE_SCRIPT_DIR, ".mjs"), (BUNDLE_DIR, ".js")])
def test_every_stage_node_has_a_workflow_script(script_dir, suffix, stages):
    missing = sorted(
        name for name in stage_node_names(stages) if not (script_dir / f"{name}{suffix}").exists()
    )

    assert missing == [], f"stage nodes without a script in {script_dir.name}"


def test_missing_agent_in_stages_is_reported():
    stages = {
        "newPathAgents": ["lens", "ghost-agent"],
        "taskTypes": {"t": {"nodes": [{"name": "n", "evidence": ["artifact:phantom"]}]}},
    }

    references = stage_agent_references(stages)

    assert missing_agents(references, {"lens"}) == ["ghost-agent", "phantom"]


def test_missing_agent_in_lenses_is_reported():
    lenses = {
        "rows": [
            {"fix": "ghost-fixer", "agents": [{"role": "ghost-role"}]},
            {"fix": "none"},
        ]
    }

    references = lens_agent_references(lenses)

    assert missing_agents(references, set()) == ["ghost-fixer", "ghost-role"]


def test_missing_agent_in_script_is_reported():
    text = "agent: 'pairingbuddy:ghost-agent', role: 'ghost-role', role: 'fix', 'pairingbuddy:code'"

    references = script_agent_references([text], {"code"})

    assert missing_agents(references, {"lens"}) == ["ghost-agent", "ghost-role"]


def test_script_agent_named_like_a_stage_is_reported():
    text = "agent: 'pairingbuddy:stage-named-ghost'"

    references = script_agent_references([text], {"code"})

    assert missing_agents(references, {"lens"}) == ["stage-named-ghost"]
