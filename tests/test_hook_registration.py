import json
import pathlib

HOOKS_JSON = pathlib.Path(__file__).parent.parent / "hooks" / "hooks.json"


def test_tap_registered_in_hooks_json():
    """hooks.json contains a PostToolUse entry that invokes tap.mjs for its recorded tools"""
    hooks_data = json.loads(HOOKS_JSON.read_text())

    entries = [
        entry
        for entry in hooks_data["hooks"]["PostToolUse"]
        if any("tap.mjs" in hook["command"] for hook in entry["hooks"])
    ]

    assert sorted(entry["matcher"] for entry in entries) == [
        "AskUserQuestion",
        "StructuredOutput|Workflow",
    ], "PostToolUse must route exactly these tools to tap.mjs"
    for entry in entries:
        for hook in entry["hooks"]:
            assert hook["type"] == "command"


def test_gate_registered_in_hooks_json():
    """hooks.json contains one PreToolUse entry that invokes gate-boot.mjs for its gated tools"""
    hooks_data = json.loads(HOOKS_JSON.read_text())

    entries = [
        entry
        for entry in hooks_data["hooks"]["PreToolUse"]
        if any("gate-boot.mjs" in hook["command"] for hook in entry["hooks"])
    ]

    assert len(entries) == 1, "PreToolUse must contain one entry for gate-boot.mjs"
    assert (
        entries[0]["matcher"]
        == "Workflow|Agent|Write|Edit|NotebookEdit|Bash|AskUserQuestion|Read|Grep|Glob|Skill"
    )
    for hook in entries[0]["hooks"]:
        assert hook["type"] == "command"
