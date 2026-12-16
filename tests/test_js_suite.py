"""Runs the JS harness suite through pytest and proves the wrapper fails correctly.

Covers the literal JS_TEST_FILES wrapper that runs `node --test` on explicit files.
"""

import contextlib
import os
import re
import time
from pathlib import Path

import pytest

from tests.js_suite import (
    JS_PARTS,
    JS_SLOW_FILES,
    JS_TEST_FILES,
    LEFTOVER_TOKEN_ENV,
    environ_carries,
    js_job_weight,
    js_jobs,
    pids_carrying,
    run_js_pool,
    run_node_tests,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = "tests/fixtures/js_harness"


def _output(result):
    return f"{result.stdout}\n{result.stderr}"


def _is_alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def _wait_until_gone(pid, seconds=3.0):
    deadline = time.monotonic() + seconds
    while _is_alive(pid) and time.monotonic() < deadline:
        time.sleep(0.05)
    return not _is_alive(pid)


def test_listed_js_files_exist():
    missing = [f for f in JS_TEST_FILES if not (REPO_ROOT / f).is_file()]

    assert JS_TEST_FILES, "JS_TEST_FILES must not be empty"
    assert "tests/js/harness.test.mjs" in JS_TEST_FILES, "harness test must be listed"
    assert missing == [], f"listed JS test files do not exist: {missing}"


def test_jobs_hold_every_listed_file_and_each_of_its_parts_once(monkeypatch):
    monkeypatch.setenv("PB_SLOW", "1")
    jobs = js_jobs()

    whole = sorted(file for file, part in jobs if part is None)
    split = sorted((file, part) for file, part in jobs if part is not None)
    assert len(jobs) == len(set(jobs)), "no job is listed twice"
    assert whole == sorted(f for f in JS_TEST_FILES if f not in JS_PARTS)
    assert split == sorted(
        (file, f"{i}/{n}") for file, n in JS_PARTS.items() for i in range(1, n + 1)
    )
    assert set(JS_PARTS) <= set(JS_TEST_FILES), "only listed files are split"


def test_jobs_start_with_the_heaviest_and_end_with_the_light():
    weights = [js_job_weight(job) for job in js_jobs()]

    assert weights == sorted(weights, reverse=True)


def test_every_split_file_takes_its_test_from_the_part_filter():
    for file in JS_PARTS:
        text = (REPO_ROOT / file).read_text()
        assert 'from "./test-parts.mjs"' in text, f"{file} is split but registers tests unfiltered"
        node_test = re.compile(r"^import \{[^}]*\btest\b[^}]*\} from \"node:test\"", re.M)
        assert not node_test.search(text), (
            f"{file} imports test from node:test, so every part would run all of it"
        )


def _fixture_names(result):
    return sorted(re.findall(r"^ok \d+ - (part fixture test \d)$", result.stdout, re.M))


def test_the_parts_of_a_file_run_each_of_its_tests_exactly_once():
    fixture = f"{FIXTURES}/five_parts.test.mjs"
    seen = []
    for part in ("1/2", "2/2"):
        result = run_node_tests([fixture], cwd=REPO_ROOT, part=part)
        assert result.returncode == 0, _output(result)
        seen.append(_fixture_names(result))

    assert seen[0] and seen[1], "each part runs some tests"
    assert set(seen[0]).isdisjoint(seen[1]), "no test runs in two parts"
    assert sorted(seen[0] + seen[1]) == [f"part fixture test {n}" for n in range(1, 6)]


def test_without_a_part_a_split_file_runs_all_its_tests(monkeypatch):
    monkeypatch.setenv("PB_TEST_PART", "1/5")  # a stray one in the caller's env is not passed on

    result = run_node_tests([f"{FIXTURES}/five_parts.test.mjs"], cwd=REPO_ROOT)

    assert result.returncode == 0, _output(result)
    assert len(_fixture_names(result)) == 5


@pytest.mark.parametrize("part", ["0/2", "3/2", "2", "a/b"])
def test_a_malformed_part_fails_the_file(part):
    result = run_node_tests([f"{FIXTURES}/five_parts.test.mjs"], cwd=REPO_ROOT, part=part)

    assert result.returncode != 0, f"PB_TEST_PART={part} must not pass:\n{_output(result)}"


def test_a_part_that_runs_no_test_fails():
    result = run_js_pool([(f"{FIXTURES}/five_parts.test.mjs", "6/6")], cwd=REPO_ROOT, workers=1)

    assert not result.passed, f"a part that ran no test must not pass:\n{result.report()}"


def test_the_pool_names_each_failing_job_and_passes_the_rest():
    passing = (f"{FIXTURES}/passes.test.mjs", None)
    failing = (f"{FIXTURES}/always_fails.test.mjs", None)

    result = run_js_pool([passing, failing], cwd=REPO_ROOT, workers=2)

    assert not result.passed
    assert [job for job, _ in result.failures] == [failing]
    assert "fixture always fails deliberately" in result.report()


def test_the_pool_times_out_each_job_on_its_own(tmp_path, monkeypatch):
    pid_file = tmp_path / "pids.txt"
    monkeypatch.setenv("HANG_PID_FILE", str(pid_file))
    passing = (f"{FIXTURES}/passes.test.mjs", None)
    hanging = (f"{FIXTURES}/hangs.test.mjs", None)

    try:
        result = run_js_pool([hanging, passing], cwd=REPO_ROOT, workers=2, timeout=3)
    finally:
        for pid in pid_file.read_text().split() if pid_file.exists() else []:
            with contextlib.suppress(ProcessLookupError):
                os.kill(int(pid), 9)

    assert [job for job, _ in result.failures] == [hanging]
    assert "timed out" in result.report()


def test_the_pool_runs_jobs_side_by_side(tmp_path):
    slow = tmp_path / "slow.test.mjs"
    slow.write_text(
        'import { test } from "node:test";\n'
        'test("waits", () => new Promise((done) => setTimeout(done, 1500)));\n'
    )
    jobs = [(str(slow), None)] * 4

    started = time.monotonic()
    result = run_js_pool(jobs, cwd=REPO_ROOT, workers=4)

    assert result.passed, result.report()
    assert time.monotonic() - started < 4.5, "four 1.5 s files on four workers run at once"


def test_listed_js_files_pass():
    result = run_js_pool(js_jobs(), cwd=REPO_ROOT)

    assert result.passed, result.report()


def test_every_js_test_file_is_listed():
    on_disk = sorted(
        p.relative_to(REPO_ROOT).as_posix() for p in (REPO_ROOT / "tests/js").glob("*.test.mjs")
    )

    unlisted = [f for f in on_disk if f not in JS_TEST_FILES]

    assert unlisted == [], f"add these to JS_TEST_FILES in tests/js_suite.py: {unlisted}"


def test_passing_fixture_passes():
    result = run_node_tests([f"{FIXTURES}/passes.test.mjs"], cwd=REPO_ROOT)

    assert result.returncode == 0, f"a plain passing file must succeed:\n{_output(result)}"


def test_missing_listed_file_fails():
    real_file = "tests/js/harness.test.mjs"
    missing_file = "tests/js/does_not_exist.test.mjs"

    result = run_node_tests([real_file, missing_file], cwd=REPO_ROOT)

    output = _output(result)
    assert result.returncode != 0, f"a missing listed file must not report success:\n{output}"
    assert missing_file in output, f"output must name the missing file:\n{output}"


def test_failing_node_test_fails():
    failing_file = f"{FIXTURES}/always_fails.test.mjs"
    failing_test_name = "fixture always fails deliberately"

    result = run_node_tests([failing_file], cwd=REPO_ROOT)

    output = _output(result)
    assert failing_file not in JS_TEST_FILES, "fixture must stay outside the literal list"
    assert result.returncode != 0, f"a failing node test must not report success:\n{output}"
    assert failing_test_name in output, f"output must name the failing test:\n{output}"


def test_empty_file_list_fails_without_discovering_tests():
    result = run_node_tests([], cwd=REPO_ROOT)

    output = _output(result)
    assert result.returncode != 0, f"an empty list must not report success:\n{output}"
    assert "always fails deliberately" not in output, (
        f"an empty list must not fall back to node's discovery:\n{output}"
    )


@pytest.mark.parametrize(
    "fixture_name",
    [
        "zero_tests.test.mjs",
        "all_skipped.test.mjs",
        "partly_skipped.test.mjs",
        "partly_todo.test.mjs",
    ],
)
def test_listed_file_that_proves_nothing_fails(fixture_name):
    listed_file = f"{FIXTURES}/{fixture_name}"

    result = run_node_tests([listed_file], cwd=REPO_ROOT)

    output = _output(result)
    assert listed_file not in JS_TEST_FILES, "fixture must stay outside the literal list"
    assert result.returncode != 0, (
        f"{fixture_name} ran no real passing test and must not succeed:\n{output}"
    )


def test_hanging_file_times_out_with_output_and_leaves_no_process(tmp_path, monkeypatch):
    pid_file = tmp_path / "pids.txt"
    monkeypatch.setenv("HANG_PID_FILE", str(pid_file))
    hanging_file = f"{FIXTURES}/hangs.test.mjs"
    pids = []

    try:
        result = run_node_tests([hanging_file], cwd=REPO_ROOT, timeout=3)
        pids = [int(p) for p in pid_file.read_text().split()]
    finally:
        for pid in pid_file.read_text().split() if pid_file.exists() else []:
            with contextlib.suppress(ProcessLookupError):
                os.kill(int(pid), 9)

    output = _output(result)
    assert hanging_file not in JS_TEST_FILES, "fixture must stay outside the literal list"
    assert result.returncode != 0, f"a timed-out run must not report success:\n{output}"
    assert "timed out" in output.lower(), f"output must say the run timed out:\n{output}"
    assert "hang fixture started" in output, (
        f"output captured before the kill must be returned:\n{output}"
    )
    assert len(pids) == 2, f"fixture must record its own and its child's pid, got {pids}"
    assert [_wait_until_gone(pid) for pid in pids] == [True, True], (
        f"processes {pids} survived the timeout"
    )


# A test file that leaves a process running (seen: node setInterval children of
# tests/js/pb-test.test.mjs alive after suite runs) fails, and the process is stopped.
# Every process the file starts carries the job's token, whatever group it set up.
def test_ps_with_the_environment_reads_the_pids_that_carry_the_token():
    text = "\n".join(
        [
            f"  30 node -e setInterval(()=>{{}},1000) HOME=/x {LEFTOVER_TOKEN_ENV}=tok-a TERM=x",
            f"  31 node child.js {LEFTOVER_TOKEN_ENV}=tok-b",
            f"  32 grep X{LEFTOVER_TOKEN_ENV}=tok-a",
            f"  33 node {LEFTOVER_TOKEN_ENV}=tok-ab",
            "  34 /bin/sleep 5",
            "not a row",
        ]
    )

    # macOS prints the environment after the command: what comes before the token is shown.
    assert pids_carrying(text, "tok-a") == [(30, "node -e setInterval(()=>{},1000) HOME=/x")]


def test_a_linux_environ_file_carries_the_token_only_as_its_whole_value():
    environ = f"HOME=/x\0{LEFTOVER_TOKEN_ENV}=tok-a\0TERM=x\0".encode()

    assert environ_carries(environ, "tok-a") is True
    assert environ_carries(environ, "tok") is False
    assert environ_carries(b"HOME=/x\0", "tok-a") is False


def test_a_file_that_leaves_a_process_running_fails_and_the_process_is_stopped(
    tmp_path, monkeypatch
):
    pid_file = tmp_path / "left.pid"
    monkeypatch.setenv("LEFT_PID_FILE", str(pid_file))
    leaking_file = f"{FIXTURES}/leaves_child.test.mjs"
    pid = None

    try:
        result = run_node_tests([leaking_file], cwd=REPO_ROOT)
        pid = int(pid_file.read_text())
        gone = _wait_until_gone(pid, seconds=1.0)
    finally:
        if pid is not None:
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, 9)

    output = _output(result)
    assert leaking_file not in JS_TEST_FILES, "fixture must stay outside the literal list"
    assert result.returncode != 0, f"a file that leaves a process must fail:\n{output}"
    assert f"left 1 process running: {pid} " in output, output
    assert gone, f"process {pid} the file left was not stopped"


def test_a_file_that_leaves_nothing_running_passes_as_before():
    result = run_node_tests([f"{FIXTURES}/passes.test.mjs"], cwd=REPO_ROOT)

    assert result.returncode == 0, _output(result)
    assert "left" not in result.stderr


# The slow tier (human, 2026-12-13): whole-run tests run on the full suite (PB_SLOW=1,
# which pb sets from the runner's full_env at task end and publish), not on the suite pb
# runs at each step's commit.
def _slow_guarded():
    return sorted(
        p.relative_to(REPO_ROOT).as_posix()
        for p in (REPO_ROOT / "tests/js").glob("*.test.mjs")
        if 'import "./slow-tier.mjs";' in p.read_text()
    )


def test_the_slow_tier_is_the_real_mod_runner_check():
    # The whole-run soak and stop-family matrices are retired (Task 116b): their scenarios are
    # unit tests of the failure patterns (tests/js/step-scenarios.test.mjs, failure-scenarios).
    assert JS_SLOW_FILES == ["tests/js/real-runners-mod.test.mjs"]


def test_every_slow_file_is_listed_and_guards_itself():
    assert sorted(JS_SLOW_FILES) == _slow_guarded(), (
        "a slow file imports ./slow-tier.mjs first, and only slow files do"
    )
    assert [f for f in JS_SLOW_FILES if f not in JS_TEST_FILES] == []


def test_without_pb_slow_the_jobs_leave_the_slow_tier_out(monkeypatch):
    monkeypatch.delenv("PB_SLOW", raising=False)

    files = {name for name, _ in js_jobs()}

    assert files == set(JS_TEST_FILES) - set(JS_SLOW_FILES)


def test_with_pb_slow_the_jobs_hold_every_file(monkeypatch):
    monkeypatch.setenv("PB_SLOW", "1")

    files = {name for name, _ in js_jobs()}

    assert files == set(JS_TEST_FILES)


def test_a_slow_file_run_without_pb_slow_runs_none_of_its_tests(monkeypatch, tmp_path):
    monkeypatch.delenv("PB_SLOW", raising=False)
    log = tmp_path / "ran.txt"
    monkeypatch.setenv("SLOW_FIXTURE_LOG", str(log))

    result = run_node_tests([f"{FIXTURES}/slow_file.test.mjs"], cwd=REPO_ROOT)

    assert not log.exists(), "no test of a slow file runs in the step suite"
    assert "slow tier" in _output(result)


def test_a_slow_file_run_with_pb_slow_runs_its_tests(monkeypatch, tmp_path):
    monkeypatch.setenv("PB_SLOW", "1")
    log = tmp_path / "ran.txt"
    monkeypatch.setenv("SLOW_FIXTURE_LOG", str(log))

    result = run_node_tests([f"{FIXTURES}/slow_file.test.mjs"], cwd=REPO_ROOT)

    assert result.returncode == 0, _output(result)
    assert log.read_text() == "ran\n"
