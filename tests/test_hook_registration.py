import json
import pathlib

HOOKS_JSON = pathlib.Path(__file__).parent.parent / "hooks" / "hooks.json"


def _commands_by_event():
    hooks_data = json.loads(HOOKS_JSON.read_text())
    return {
        event: [
            (entry.get("matcher"), hook["command"]) for entry in entries for hook in entry["hooks"]
        ]
        for event, entries in hooks_data["hooks"].items()
    }


def test_solo_progress_hook_file_is_absent():
    """hooks/solo-progress.mjs is not shipped"""
    assert not (HOOKS_JSON.parent / "solo-progress.mjs").exists()


def test_no_hook_command_mentions_solo_progress():
    """No hooks.json command in any event mentions solo-progress.mjs"""
    commands = [command for pairs in _commands_by_event().values() for _, command in pairs]

    assert [c for c in commands if "solo-progress.mjs" in c] == []


def test_post_tool_use_does_not_invoke_guardian():
    """No PostToolUse command invokes guardian.mjs"""
    commands = [command for _, command in _commands_by_event()["PostToolUse"]]

    assert [c for c in commands if "guardian.mjs" in c] == []


def test_compact_session_start_still_invokes_guardian_always():
    """A SessionStart matcher 'compact' still invokes 'guardian.mjs always'"""
    commands = [
        command for matcher, command in _commands_by_event()["SessionStart"] if matcher == "compact"
    ]

    assert any(c.endswith("guardian.mjs always") for c in commands)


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
