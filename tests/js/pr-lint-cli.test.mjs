// Task 68a: pb pr lint, driven through the CLI. The draft is the PR body the tap wrote to run/pr-body.md and the title
// in the pr-draft artifact the tap filed under run/task/artifacts (the tap writes no separate title file).
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { classOf, matchVerb } from "../../shared-node/verbs.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { pb, pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim } from "./gh-shim-fixture.mjs";
import { CLEAN_BODY, CLEAN_TITLE, repoWithDrafts } from "./publish-fixture.mjs";
import { sha256 } from "./tap-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const GATE = join(ROOT, "hooks", "gate-boot.mjs");
const repoWithDraft = ({ title, body }) => repoWithDrafts({ titles: { 1: title }, body });

test("cli-lints-pr-body-and-title-and-prints-result", () => {
  const bad = repoWithDraft({ title: "Added the export button", body: `${CLEAN_BODY}\nThis is a seamless upgrade.\n` });
  const clean = repoWithDraft({ title: CLEAN_TITLE, body: CLEAN_BODY });

  const dirty = pb(bad.repo, "pr", "lint");
  const ok = pb(clean.repo, "pr", "lint");

  assert.equal(dirty.code, 0, `a failed lint is a result, not a gate: ${dirty.stderr}`);
  const printed = JSON.parse(dirty.stdout);
  assert.equal(printed.ok, false);
  assert.ok(printed.failures.some(({ rule, text }) => rule === "title-form" && text === "Added the export button"), "names the title-form rule and the title");
  assert.ok(printed.failures.some(({ rule, text }) => rule === "hype" && text === "seamless"), "names the hype rule and the word");
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).ok, true);
  assert.deepEqual(JSON.parse(ok.stdout).failures ?? [], []);
  const recorded = JSON.parse(readFileSync(join(bad.runDir, "pr-lint.json"), "utf8"));
  assert.equal(recorded.bodyHash, sha256(`${CLEAN_BODY}\nThis is a seamless upgrade.\n`), "the result is recorded with the body hash");
  assert.equal(recorded.ok, false);
});

test("lint-reads-current-attempt-draft", () => {
  const { repo } = repoWithDrafts({ titles: { 1: "Added the first draft", 2: CLEAN_TITLE }, body: CLEAN_BODY, ledgerAttempt: 1 });

  const result = pb(repo, "pr", "lint");

  assert.equal(result.code, 0, result.stderr);
  const printed = JSON.parse(result.stdout);
  assert.equal(printed.ok, false, "attempt 1's title is linted, not attempt 2's");
  assert.ok(printed.failures.some(({ rule, text }) => rule === "title-form" && text === "Added the first draft"), "names attempt 1's title");
});

// The gate sees a Bash call from the runner agent. A verb the table leaves out is denied; a runner verb is allowed.
function gateDecision(command) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pr-lint-gate-")));
  after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  mkdirSync(join(dir, ".pairingbuddy", "run", "task"), { recursive: true });
  writeLedger(join(dir, ".pairingbuddy", "run", "task", "ledger.json"), baseLedger());
  const payload = {
    session_id: "s1", cwd: dir, permission_mode: "default", hook_event_name: "PreToolUse", agent_type: "pairingbuddy:runner",
    agent_id: "a1", tool_name: "Bash", tool_input: { command, description: "run it" },
  };
  const { stdout } = spawnSync(process.execPath, [GATE], { cwd: dir, input: JSON.stringify(payload), encoding: "utf8", env: { ...process.env, CLAUDE_PLUGIN_ROOT: ROOT } });
  return stdout === "" ? "none" : JSON.parse(stdout).hookSpecificOutput.permissionDecision;
}

test("pr-lint-verb-is-classified-for-the-runner", () => {
  const verb = matchVerb(["pr", "lint"]);

  assert.equal(verb, "pr lint");
  assert.equal(classOf(verb), "runner");
  assert.equal(gateDecision(`node ${join(ROOT, "cli", "pb.mjs")} pr lint`), "allow", "the gate allows the runner's pr lint");
});

// Scenario: pr-draft-cli-and-tap
const REDRAFT_KEY = "pr-draft.fix.g1.r2.a1";
const redraft = (title) => ({ pb_key: REDRAFT_KEY, title, body: CLEAN_BODY, labels: [], base: "main", coordination: null });

test("pr-lint-uses-newest-standing-draft", () => {
  const { repo, runDir } = repoWithDrafts({ titles: { 1: "Added the first draft" }, body: CLEAN_BODY });
  writeFileSync(join(runDir, "task", "artifacts", `${REDRAFT_KEY}.json`), JSON.stringify(redraft(CLEAN_TITLE)));

  const result = pb(repo, "pr", "lint");

  assert.equal(result.code, 0, result.stderr);
  const printed = JSON.parse(result.stdout);
  assert.deepEqual(printed.failures, [], "the kept redraft's good title is linted, not the first draft's bad one");
  assert.equal(printed.ok, true);
});

test("pr-lint-ignores-rejected-redraft", () => {
  const { repo, runDir } = repoWithDrafts({ titles: { 1: CLEAN_TITLE }, body: CLEAN_BODY });
  mkdirSync(join(runDir, "task", "rejected"), { recursive: true });
  writeFileSync(join(runDir, "task", "rejected", `${REDRAFT_KEY}.json`), JSON.stringify(redraft("Added a rejected redraft")));

  const result = pb(repo, "pr", "lint");

  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).ok, true, "a redraft moved to run/task/rejected is not used");
});

// gh refuses a PR whose label the repo does not have, after the push, so the lint finds it while a redraft can still fix it.
test("lint-fails-a-label-the-repo-does-not-have", () => {
  const { repo, runDir } = repoWithDraft({ title: CLEAN_TITLE, body: CLEAN_BODY });
  const file = join(runDir, "task", "artifacts", readdirSync(join(runDir, "task", "artifacts"))[0]);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), labels: ["area:cli", "area:api-docs"] }));
  const gh = installGhShim();

  const result = pbWithEnv(repo, gh.env({ GH_SHIM_LABELS: JSON.stringify(["area:cli", "area:api", "docs"]) }), "pr", "lint");

  assert.equal(result.code, 0, result.stderr);
  const printed = JSON.parse(result.stdout);
  assert.equal(printed.ok, false, "a missing label fails the lint");
  const failure = printed.failures.find(({ rule }) => rule === "label-exists");
  assert.equal(failure?.text, "area:api-docs", `names the missing label: ${JSON.stringify(printed.failures)}`);
  assert.match(failure.message, /area:api/, "the remedy names the closest label the repo has");
});
