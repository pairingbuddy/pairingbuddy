// The tracked docs (ARCHITECTURE.md, CLAUDE.md, CHANGELOG.md, README.md) hold the durable decisions and must match the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TOP_LEVEL_DOCS = ["ARCHITECTURE.md", "CLAUDE.md", "CHANGELOG.md", "README.md"];

// Each line of `text` that names docs/plans/, as "file:line: text".
function scanPlansReferences(file, text) {
  return text
    .split("\n")
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => line.includes("docs/plans/"))
    .map(({ line, n }) => `${file}:${n}: ${line.trim()}`);
}

test("docs-have-no-plans-reference", () => {
  const hits = TOP_LEVEL_DOCS.flatMap((file) =>
    scanPlansReferences(file, readFileSync(ROOT + file, "utf8")),
  );

  assert.deepEqual(hits, [], `docs must not name docs/plans/:\n${hits.join("\n")}`);
});

test("plans-scan-flags-planted-reference", () => {
  const planted = "# Title\nSee [the plan](docs/plans/t12.md) for details.\nDone.";
  const clean = "# Title\nNothing about plans here.\nDone.";

  const plantedHits = scanPlansReferences("DOC.md", planted);
  const cleanHits = scanPlansReferences("DOC.md", clean);

  assert.deepEqual(plantedHits, ["DOC.md:2: See [the plan](docs/plans/t12.md) for details."]);
  assert.deepEqual(cleanHits, []);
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
