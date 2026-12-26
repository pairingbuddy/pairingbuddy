// The tracked docs (ARCHITECTURE.md, CLAUDE.md, CHANGELOG.md, README.md) hold the durable decisions and must match the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const folders = ["skills", "agents", "commands", "tests"].map((dir) => ({
    dir,
    markdown: docFilesUnder(dir).filter((file) => file.endsWith(".md")),
  }));
  const files = [...TOP_LEVEL_DOCS, "CONTRIBUTING.md", ...folders.flatMap(({ markdown }) => markdown)];

  const hits = files.flatMap((file) => scanPlansReferences(file, readFileSync(ROOT + file, "utf8")));

  for (const { dir, markdown } of folders) {
    assert.ok(markdown.length > 0, `no markdown found under ${dir}/ to scan`);
  }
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

test("claude-md-summary-schema-count-matches", () => {
  const claudeMd = readFileSync(ROOT + "CLAUDE.md", "utf8");
  const stated = Number(claudeMd.match(/State management via JSON files \((\d+) schemas\)/)?.[1]);
  const files = readdirSync(ROOT + "contracts/schemas").filter((f) => f.endsWith(".schema.json")).length;

  assert.equal(stated, files, `CLAUDE.md's Architecture summary says ${stated} schemas, contracts/schemas has ${files} *.schema.json files`);
});

test("architecture-md-schema-counts-match", () => {
  const architecture = readFileSync(ROOT + "ARCHITECTURE.md", "utf8");
  const tree = Number(architecture.match(/schemas\/\s+# JSON schemas for state contracts \((\d+) total\)/)?.[1]);
  const section = Number(architecture.match(/^(\d+) JSON schemas define state contracts/m)?.[1]);
  const files = readdirSync(ROOT + "contracts/schemas").filter((f) => f.endsWith(".schema.json")).length;

  assert.deepEqual(
    { tree, section },
    { tree: files, section: files },
    `ARCHITECTURE.md says ${tree} schemas in its directory tree and ${section} under JSON Schemas, contracts/schemas has ${files} *.schema.json files`,
  );
});

test("architecture-md-schema-group-lists-match", () => {
  const architecture = readFileSync(ROOT + "ARCHITECTURE.md", "utf8");
  const section = architecture.split(/^### JSON Schemas$/m)[1]?.split(/^(?:---|##)/m)[0] ?? "";
  // [text before the first group, header, stated count, body, header, stated count, body, ...]
  const parts = section.split(/^\*\*(.+?) \((\d+)\):\*\*$/m);
  const groups = [];
  for (let i = 1; i < parts.length; i += 3) {
    groups.push({ group: parts[i], stated: Number(parts[i + 1]), names: parts[i + 2].match(/[a-z0-9-]+\.schema\.json/g) ?? [] });
  }
  const files = readdirSync(ROOT + "contracts/schemas").filter((f) => f.endsWith(".schema.json")).sort();

  assert.ok(groups.length > 0, "ARCHITECTURE.md's JSON Schemas section has no '**Name (N):**' groups");
  assert.deepEqual(
    groups.map(({ group, stated }) => ({ group, count: stated })),
    groups.map(({ group, names }) => ({ group, count: names.length })),
    "each ARCHITECTURE.md JSON Schemas group count must equal the number of names listed under it",
  );
  assert.deepEqual(
    groups.flatMap(({ names }) => names).sort(),
    files,
    "the names listed under ARCHITECTURE.md's JSON Schemas groups must be exactly the *.schema.json files in contracts/schemas",
  );
});

test("prose-agent-and-skill-counts-match", () => {
  const claudeMd = readFileSync(ROOT + "CLAUDE.md", "utf8");
  const architecture = readFileSync(ROOT + "ARCHITECTURE.md", "utf8");
  const summary = claudeMd.match(/Agent and skill structure \((\d+) agents, (\d+) skills\)/);
  const all = architecture.match(/All (\d+) agents include/);
  const agents = readdirSync(ROOT + "agents").filter((f) => f.endsWith(".md")).length;
  const skills = readdirSync(ROOT + "skills", { withFileTypes: true }).filter(
    (d) => d.isDirectory() && existsSync(ROOT + `skills/${d.name}/SKILL.md`),
  ).length;

  assert.deepEqual(
    { summaryAgents: Number(summary?.[1]), summarySkills: Number(summary?.[2]), architectureAgents: Number(all?.[1]) },
    { summaryAgents: agents, summarySkills: skills, architectureAgents: agents },
    `the agent and skill counts in CLAUDE.md's Architecture summary and ARCHITECTURE.md's 'All N agents' must match the repo: ${agents} agents/*.md, ${skills} skill folders with a SKILL.md`,
  );
});

// The top-level directories named in the directory tree under "## Project Structure".
// Only that section is searched, and the tree is the code fence that has tree lines in it,
// so an earlier unrelated fence in the section is not mistaken for it.
function structureBlockDirs(text) {
  const section = text.split("## Project Structure")[1]?.split(/^## /m)[0] ?? "";
  const fences = section.split("```").filter((_, i) => i % 2 === 1);
  const block = fences.find((f) => /^[├└]── /m.test(f)) ?? "";
  return [...block.matchAll(/^[├└]── ([A-Za-z0-9._-]+)\//gm)].map((m) => m[1]);
}

// The Project Structure block lists the repo's top-level directories (the plugin's source), so the block
// and the disk must agree both ways: nothing listed is missing, and no source directory goes unlisted.
test("claude-md-structure-paths-exist", () => {
  const claudeMd = readFileSync(ROOT + "CLAUDE.md", "utf8");
  const listed = structureBlockDirs(claudeMd);
  // Top-level directories that are not plugin source, so the block need not list them:
  // docs and scripts (project material), types (type stubs), node_modules (installed packages).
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

// The text of the "###" headings under the "## <parent>" heading, up to the next "## " heading, outside code fences.
function subsectionHeadings(text, parent) {
  let fenced = false;
  let inside = false;
  const found = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    else if (!fenced) {
      if (/^## /.test(line)) inside = line.replace(/^## /, "").trim() === parent;
      else if (inside) {
        const m = line.match(/^### (.+?)\s*$/);
        if (m) found.push(m[1]);
      }
    }
  }
  return found;
}

const REQUIRED_WORKFLOW_SECTIONS = {
  stages: /^stages$/i,
  enforcement: /^enforcement$/i,
  "run state": /^run state$/i,
  gates: /^gates$/i,
  "course checker and rollback": /^course checker and rollback$/i,
  git: /^git$/i,
  "what stays bypassable": /^what stays bypassable$/i,
};

function missingWorkflowSections(text) {
  const headings = subsectionHeadings(text, "Deterministic Workflows");
  return Object.keys(REQUIRED_WORKFLOW_SECTIONS).filter(
    (topic) => !headings.some((h) => REQUIRED_WORKFLOW_SECTIONS[topic].test(h)),
  );
}

test("architecture-has-required-sections", () => {
  const missing = missingWorkflowSections(readFileSync(ROOT + "ARCHITECTURE.md", "utf8"));

  assert.deepEqual(missing, [], `ARCHITECTURE.md "Deterministic Workflows" has no subsection for: ${missing.join(", ")}`);
});

test("required-sections-check-flags-missing-and-misplaced-headings", () => {
  const complete = Object.keys(REQUIRED_WORKFLOW_SECTIONS)
    .map((t) => `### ${t}`)
    .join("\n\nbody\n\n");
  const full = `## Deterministic Workflows\n\n${complete}\n`;
  const withoutGit = full.replace("### git", "### other");
  const wrongParent = full.replace("## Deterministic Workflows", "## Something Else");
  const outsideSection = `## Deterministic Workflows\n\n### stages\n\n## Later\n\n### git\n`;

  assert.deepEqual(missingWorkflowSections(full), []);
  assert.deepEqual(missingWorkflowSections(withoutGit), ["git"]);
  assert.equal(missingWorkflowSections(wrongParent).length, Object.keys(REQUIRED_WORKFLOW_SECTIONS).length);
  assert.ok(missingWorkflowSections(outsideSection).includes("git"));
});

// Lasting properties of the changelog (Keep a Changelog): it keeps an [Unreleased] section
// for the next release, and no merge conflict markers are left in it.
test("changelog-keeps-one-unreleased-section-without-conflict-markers", () => {
  const changelog = readFileSync(ROOT + "CHANGELOG.md", "utf8");
  const lines = changelog.split("\n");

  const unreleasedHeadings = lines.filter((l) => /^## \[Unreleased\]/i.test(l));
  const markers = lines.filter((l) => /^(<{7}|={7}|>{7})(\s|$)/.test(l));

  assert.equal(unreleasedHeadings.length, 1, "CHANGELOG.md must have exactly one '## [Unreleased]' section");
  assert.deepEqual(markers, [], `CHANGELOG.md has conflict markers:\n${markers.join("\n")}`);
});

// Every text file under `dir` (relative to the repo root), whatever its extension, as repo-relative paths.
// A file with a NUL byte is binary (images, .DS_Store) and is skipped.
function docFilesIn(root, dir) {
  return readdirSync(root + dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return docFilesIn(root, path);
    return readFileSync(root + path).includes(0) ? [] : [path];
  });
}

// Takes only the directory, so it is safe to pass straight to flatMap (which also passes an index).
function docFilesUnder(dir) {
  return docFilesIn(ROOT, dir);
}

// Each docs/plans/ reference in the text files under `dirs` of the tree at `root`, as "file:line: text".
function scanDocsDirs(root, dirs) {
  return dirs
    .flatMap((dir) => docFilesIn(root, dir))
    .flatMap((file) => scanPlansReferences(file, readFileSync(root + file, "utf8")));
}

test("design-and-spike-docs-have-no-plans-reference", () => {
  const dirs = ["docs/design", "docs/spikes"];
  const files = dirs.flatMap(docFilesUnder);

  const hits = scanDocsDirs(ROOT, dirs);

  assert.ok(files.length > 0, "no design or spike docs found to scan");
  assert.deepEqual(hits, [], `design and spike docs must not name docs/plans/:\n${hits.join("\n")}`);
});

test("design-and-spike-scan-flags-planted-reference", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-scan-")) + "/";
  try {
    mkdirSync(root + "docs/design/round-1", { recursive: true });
    mkdirSync(root + "docs/spikes", { recursive: true });
    writeFileSync(root + "docs/design/round-1/README.md", "# Design\nSee docs/plans/t12.md here.\n");
    writeFileSync(root + "docs/spikes/notes.txt", "clean line\nplan: [p](docs/plans/x.md)\n");
    writeFileSync(root + "docs/spikes/clean.md", "nothing to see\n");

    const hits = scanDocsDirs(root, ["docs/design", "docs/spikes"]);
    const cleanHits = scanDocsDirs(root, ["docs/spikes"]).filter((h) => h.startsWith("docs/spikes/clean.md"));

    assert.deepEqual(hits.sort(), [
      "docs/design/round-1/README.md:2: See docs/plans/t12.md here.",
      "docs/spikes/notes.txt:2: plan: [p](docs/plans/x.md)",
    ]);
    assert.deepEqual(cleanHits, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("capture-scripts-use-real-plan-path-and-scrub-to-placeholder", () => {
  const source = readFileSync(`${ROOT}docs/design/progress-mod/t11a-critique/u4/capture.mjs`, "utf8");
  const usesImportedPlanPath = /import\s*\{[^}]*\bPLAN_PATH\b[^}]*\}\s*from\s*"[^"]*smoke\/s9\.mjs"/.test(source);
  const namesPlansFolder = source.includes("docs/plans");
  const scrubsPlanFolder = /\.replace(All)?\([^)]*PLAN_PATH/.test(source);

  assert.ok(usesImportedPlanPath, "capture.mjs must take the real plan path from PLAN_PATH in tests/smoke/s9.mjs");
  assert.equal(namesPlansFolder, false, "capture.mjs must not spell the docs/plans literal");
  assert.ok(scrubsPlanFolder, "capture.mjs must scrub the plan folder (derived from PLAN_PATH) to the placeholder in what it commits");
});

test("replay-scripts-use-plan-path-constant", () => {
  const dir = `${ROOT}docs/design/progress-mod/t11a-critique/`;
  const files = ["u1/replay.mjs", "u3/replay-for-side-by-side.mjs", "u3/side-by-side.mjs"];
  const planFile = "docs/tasks/discounts.md";

  const report = files.map((file) => {
    const source = readFileSync(dir + file, "utf8");
    return {
      file,
      declaresConstant: /^const PLAN_PATH = "[^"]+";/m.test(source),
      planFileLiterals: source.split(`"${planFile}"`).length - 1,
      placeholderLiterals: source.split("<plans-dir>").length - 1,
    };
  });

  for (const { file, declaresConstant, planFileLiterals, placeholderLiterals } of report) {
    assert.ok(declaresConstant, `${file} must declare a PLAN_PATH constant`);
    assert.equal(placeholderLiterals, 0, `${file} must not spell the '<plans-dir>' literal`);
    assert.ok(planFileLiterals <= 1, `${file} spells "${planFile}" ${planFileLiterals} times; it must use PLAN_PATH instead`);
  }
});

test("capture-output-scrubs-plan-folder-to-docs-tasks", () => {
  const dir = `${ROOT}docs/design/progress-mod/t11a-critique/`;
  const capture = readFileSync(`${dir}u4/capture.mjs`, "utf8");
  const replayFiles = ["u1/replay.mjs", "u3/replay-for-side-by-side.mjs"];

  const scrubTarget = capture.match(/^const PLAN_DIR_PLACEHOLDER = "([^"]*)";/m)?.[1];
  const replayPlanDirs = replayFiles.map((file) => ({
    file,
    planDir: readFileSync(dir + file, "utf8").match(/^const PLAN_PATH = "([^"]+)";/m)?.[1]?.replace(/\/[^/]*$/, ""),
  }));

  assert.equal(scrubTarget, "docs/tasks", "capture.mjs must scrub the plan folder to docs/tasks, the folder the replay sources emit");
  assert.equal(capture.includes("<plans-dir>"), false, "capture.mjs must not spell the '<plans-dir>' literal");
  for (const { file, planDir } of replayPlanDirs) {
    assert.equal(planDir, scrubTarget, `${file} must emit the same plan folder capture.mjs scrubs to`);
  }
});

test("html-placeholder-escaped-and-plan-path-hoisted", () => {
  const source = readFileSync(`${ROOT}docs/design/progress-mod/round-5/src/mocks.py`, "utf8");
  const planFile = "deterministic-workflows.md";

  const htmlLinesWithRawPlaceholder = source
    .split("\n")
    .map((text, index) => ({ line: index + 1, text }))
    .filter(({ text }) => text.includes("</div>") && text.includes("<plans-dir>"));
  const declaresConstant = /^PLAN_PATH = "[^"]+"/m.test(source);
  const planFileLiterals = source.split(planFile).length - 1;

  assert.deepEqual(
    htmlLinesWithRawPlaceholder.map(({ line }) => line),
    [],
    "mocks.py must escape the '<plans-dir>' placeholder in its HTML string, or the browser reads it as a tag",
  );
  assert.ok(declaresConstant, "mocks.py must declare a PLAN_PATH constant");
  assert.ok(planFileLiterals <= 1, `mocks.py spells ${planFile} ${planFileLiterals} times; it must use PLAN_PATH instead`);
});

test("design-and-spike-leftover-plan-paths-moved-to-tasks", () => {
  const dirs = ["docs/design", "docs/spikes"];
  const placeholder = /(<|&lt;)plans-dir(>|&gt;)/;

  const hits = dirs
    .flatMap(docFilesUnder)
    .flatMap((file) =>
      readFileSync(ROOT + file, "utf8")
        .split("\n")
        .map((line, i) => ({ line, n: i + 1 }))
        .filter(({ line }) => placeholder.test(line))
        .map(({ line, n }) => `${file}:${n}: ${line.trim()}`),
    );

  assert.deepEqual(hits, [], `design and spike docs must name docs/tasks, not the '<plans-dir>' placeholder:\n${hits.join("\n")}`);
});

// Each docs/plans/ reference in the docs of the repo at `root`. A doc or folder the tree lacks is skipped.
function scanRepoDocs(root) {
  const fileHits = [...TOP_LEVEL_DOCS, "CONTRIBUTING.md"]
    .filter((file) => existsSync(root + file))
    .flatMap((file) => scanPlansReferences(file, readFileSync(root + file, "utf8")));
  const dirs = ["docs/design", "docs/spikes"].filter((dir) => existsSync(root + dir));
  const markdownHits = ["skills", "agents", "commands", "tests"]
    .filter((dir) => existsSync(root + dir))
    .flatMap((dir) => docFilesIn(root, dir))
    .filter((file) => file.endsWith(".md"))
    .flatMap((file) => scanPlansReferences(file, readFileSync(root + file, "utf8")));
  return [...fileHits, ...scanDocsDirs(root, dirs), ...markdownHits];
}

test("plans-scan-flags-contributing-skills-agents", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-scan-")) + "/";
  try {
    mkdirSync(root + "skills/coding/reference", { recursive: true });
    mkdirSync(root + "agents", { recursive: true });
    mkdirSync(root + "commands", { recursive: true });
    writeFileSync(root + "CONTRIBUTING.md", "# Contributing\nSee docs/plans/a.md first.\n");
    writeFileSync(root + "skills/coding/reference/deep.md", "docs/plans/b.md holds it.\n");
    writeFileSync(root + "agents/planner.md", "# Planner\n\nWrites docs/plans/c.md.\n");
    writeFileSync(root + "commands/plan.md", "Read docs/plans/d.md.\n");
    writeFileSync(root + "skills/coding/SKILL.md", "nothing about plans here\n");

    const hits = scanRepoDocs(root);

    assert.deepEqual(hits.sort(), [
      "CONTRIBUTING.md:2: See docs/plans/a.md first.",
      "agents/planner.md:3: Writes docs/plans/c.md.",
      "commands/plan.md:1: Read docs/plans/d.md.",
      "skills/coding/reference/deep.md:1: docs/plans/b.md holds it.",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("plans-scan-flags-tests-markdown-only", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-scan-")) + "/";
  try {
    mkdirSync(root + "tests/smoke/runbooks", { recursive: true });
    writeFileSync(root + "tests/smoke/runbooks/s9.md", "# Runbook\nCopy docs/plans/s9.md first.\n");
    writeFileSync(root + "tests/smoke/s9.mjs", 'export const PLAN_PATH = "docs/plans/s9.md";\n');

    const hits = scanRepoDocs(root);

    assert.deepEqual(hits, ["tests/smoke/runbooks/s9.md:2: Copy docs/plans/s9.md first."]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("plans-scan-repo-flags-contributing-skills-agents", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-scan-")) + "/";
  const planted = ["CONTRIBUTING.md", "skills/a/b/deep.md", "agents/nested/agent.md", "commands/nested/command.md"];
  try {
    for (const file of planted) {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(root + file, "See docs/plans/x.md.\n");
    }

    const hits = scanRepoDocs(root);

    assert.deepEqual(
      hits.sort(),
      planted.map((file) => `${file}:1: See docs/plans/x.md.`).sort(),
      "the repo's docs/plans scan must report CONTRIBUTING.md and markdown at any depth under skills/, agents/ and commands/",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("plans-scan-repo-flags-tests-markdown-only", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-scan-")) + "/";
  const markdown = ["tests/notes.md", "tests/probes/a/b/deep.md"];
  const code = ["tests/plan.test.mjs", "tests/probes/a/b/probe.mjs"];
  try {
    for (const file of [...markdown, ...code]) {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(root + file, "See docs/plans/x.md.\n");
    }

    const hits = scanRepoDocs(root);

    assert.deepEqual(
      hits.sort(),
      markdown.map((file) => `${file}:1: See docs/plans/x.md.`).sort(),
      "the repo's docs/plans scan must report markdown at any depth under tests/ and no .mjs file there",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
