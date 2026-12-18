// The tracked docs (ARCHITECTURE.md, CLAUDE.md, CHANGELOG.md, README.md) hold the durable decisions and must match the repo.
import { test } from "node:test";
import assert from "node:assert/strict";

test("docs-have-no-plans-reference", () => {
  assert.fail("not implemented: no tracked top-level doc links to or names docs/plans/; the scan names file and line of each hit");
});

test("plans-scan-flags-planted-reference", () => {
  assert.fail("not implemented: the scan returns a hit for text with a planted docs/plans/ reference and none for clean text");
});

test("claude-md-agent-count-matches", () => {
  assert.fail("not implemented: CLAUDE.md agent count equals agents/*.md files and agents in contracts/agent-config.yaml, read from the repo");
});

test("claude-md-skill-count-matches", () => {
  assert.fail("not implemented: CLAUDE.md skill count equals skill folders with SKILL.md and skills in contracts/skill-config.yaml, read from the repo");
});

test("claude-md-schema-count-matches", () => {
  assert.fail("not implemented: CLAUDE.md schema count equals contracts/schemas/*.schema.json files, read from the repo");
});

test("claude-md-structure-paths-exist", () => {
  assert.fail("not implemented: every top-level directory in CLAUDE.md's Project Structure block exists, and every top-level source directory is listed there");
});

test("architecture-has-required-sections", () => {
  assert.fail("not implemented: ARCHITECTURE.md has a heading for stages, enforcement, run state, gates, the course checker and rollback, Git, and what stays bypassable");
});

test("changelog-unreleased-has-docs-entry", () => {
  assert.fail("not implemented: CHANGELOG.md has an [Unreleased] section with an entry for the T12 docs move and no conflict markers");
});
