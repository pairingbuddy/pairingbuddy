// The tracked docs (ARCHITECTURE.md, CLAUDE.md, CHANGELOG.md, README.md) hold the durable decisions and must match the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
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

// The names under the top-level `section:` key of a YAML file (its two-space-indented keys).
function yamlSectionKeys(text, section) {
  const keys = [];
  let inside = false;
  for (const line of text.split("\n")) {
    if (/^\S/.test(line)) inside = line.startsWith(`${section}:`);
    else if (inside) {
      const m = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
      if (m) keys.push(m[1]);
    }
  }
  return keys;
}

test("claude-md-agent-count-matches", () => {
  const claudeMd = readFileSync(ROOT + "CLAUDE.md", "utf8");
  const stated = Number(claudeMd.match(/agents\/\s+# Plugin agents \((\d+) total/)?.[1]);
  const files = readdirSync(ROOT + "agents").filter((f) => f.endsWith(".md")).length;
  const configured = yamlSectionKeys(readFileSync(ROOT + "contracts/agent-config.yaml", "utf8"), "agents").length;

  assert.equal(stated, files, `CLAUDE.md says ${stated} agents, agents/*.md has ${files}`);
  assert.equal(stated, configured, `CLAUDE.md says ${stated} agents, agent-config.yaml has ${configured}`);
});

test("claude-md-skill-count-matches", () => {
  const claudeMd = readFileSync(ROOT + "CLAUDE.md", "utf8");
  const stated = Number(claudeMd.match(/skills\/\s+# Skills \((\d+) total/)?.[1]);
  const folders = readdirSync(ROOT + "skills", { withFileTypes: true }).filter(
    (d) => d.isDirectory() && existsSync(ROOT + `skills/${d.name}/SKILL.md`),
  ).length;
  const configured = yamlSectionKeys(readFileSync(ROOT + "contracts/skill-config.yaml", "utf8"), "skills").length;

  assert.equal(stated, folders, `CLAUDE.md says ${stated} skills, skills/ has ${folders} folders with SKILL.md`);
  assert.equal(stated, configured, `CLAUDE.md says ${stated} skills, skill-config.yaml has ${configured}`);
});

test("claude-md-schema-count-matches", () => {
  const claudeMd = readFileSync(ROOT + "CLAUDE.md", "utf8");
  const stated = Number(claudeMd.match(/schemas\/\s+# JSON schemas for state \((\d+) total/)?.[1]);
  const files = readdirSync(ROOT + "contracts/schemas").filter((f) => f.endsWith(".schema.json")).length;

  assert.equal(stated, files, `CLAUDE.md says ${stated} schemas, contracts/schemas has ${files} *.schema.json files`);
});

// The top-level directories named in the code block under "## Project Structure".
function structureBlockDirs(text) {
  const block = text.split("## Project Structure")[1]?.split("```")[1] ?? "";
  return [...block.matchAll(/^[├└]── ([A-Za-z0-9._-]+)\//gm)].map((m) => m[1]);
}

test("claude-md-structure-paths-exist", () => {
  const claudeMd = readFileSync(ROOT + "CLAUDE.md", "utf8");
  const listed = structureBlockDirs(claudeMd);
  const notSource = new Set(["docs", "scripts", "types", "node_modules"]);
  const sourceDirs = readdirSync(ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith(".") && !d.name.endsWith(".egg-info") && !notSource.has(d.name))
    .map((d) => d.name);

  const missingOnDisk = listed.filter((d) => !existsSync(ROOT + d));
  const unlisted = sourceDirs.filter((d) => !listed.includes(d));

  assert.ok(listed.length > 0, "CLAUDE.md Project Structure block lists no directories");
  assert.deepEqual(missingOnDisk, [], `CLAUDE.md lists directories that do not exist: ${missingOnDisk.join(", ")}`);
  assert.deepEqual(unlisted, [], `top-level source directories missing from CLAUDE.md Project Structure: ${unlisted.join(", ")}`);
});

// The text of every markdown heading in `text`, outside code fences.
function headingTexts(text) {
  let fenced = false;
  const headings = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    else if (!fenced) {
      const m = line.match(/^#{1,6}\s+(.+?)\s*$/);
      if (m) headings.push(m[1]);
    }
  }
  return headings;
}

test("architecture-has-required-sections", () => {
  const headings = headingTexts(readFileSync(ROOT + "ARCHITECTURE.md", "utf8"));
  const required = {
    stages: /\bstages?\b/i,
    enforcement: /\benforcement\b/i,
    "run state": /\brun state\b/i,
    gates: /\bgates?\b/i,
    "course checker": /\bcourse checker\b/i,
    rollback: /\brollback\b/i,
    git: /\bgit\b/i,
    "what stays bypassable": /\bbypass(able)?\b/i,
  };

  const missing = Object.keys(required).filter((topic) => !headings.some((h) => required[topic].test(h)));

  assert.deepEqual(missing, [], `ARCHITECTURE.md has no heading for: ${missing.join(", ")}`);
});

// The lines of the "## [Unreleased]" section, up to the next "## " heading; empty when there is none.
function unreleasedLines(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^## \[Unreleased\]/i.test(l));
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  return end === -1 ? rest : rest.slice(0, end);
}

test("changelog-unreleased-has-docs-entry", () => {
  const changelog = readFileSync(ROOT + "CHANGELOG.md", "utf8");
  const entries = unreleasedLines(changelog).filter((l) => /^\s*- /.test(l));

  const docsEntry = entries.find((l) => /T12 docs/i.test(l) && /ARCHITECTURE\.md/.test(l) && /CLAUDE\.md/.test(l));
  const markers = changelog.split("\n").filter((l) => /^(<{7}|={7}|>{7})(\s|$)/.test(l));

  assert.ok(docsEntry, "CHANGELOG.md [Unreleased] has no entry for the T12 docs move naming ARCHITECTURE.md and CLAUDE.md");
  assert.deepEqual(markers, [], `CHANGELOG.md has conflict markers:\n${markers.join("\n")}`);
});

// Every .md and .txt file under `dir` (relative to the repo root), as repo-relative paths.
function docFilesUnder(dir) {
  return readdirSync(ROOT + dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return docFilesUnder(path);
    return /\.(md|txt)$/.test(entry.name) ? [path] : [];
  });
}

test("design-and-spike-docs-have-no-plans-reference", () => {
  const files = ["docs/design", "docs/spikes"].flatMap(docFilesUnder);

  const hits = files.flatMap((file) => scanPlansReferences(file, readFileSync(ROOT + file, "utf8")));

  assert.ok(files.length > 0, "no design or spike docs found to scan");
  assert.deepEqual(hits, [], `design and spike docs must not name docs/plans/:\n${hits.join("\n")}`);
});
