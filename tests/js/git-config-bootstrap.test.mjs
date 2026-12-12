import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, isAbsolute, sep } from "node:path";
import { loadWorktreeGitConfig as loadGitConfig, readWorktreeGitConfig as readGitConfig, GitConfigRefused, resolveWorktreeRoot, DEFAULTS } from "../../shared-node/gitconf.mjs";

// Scenario: git-config-bootstrap (unit level, node:test against shared-node/gitconf.mjs in a temp dir).

test("first-use-writes-d21-defaults", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gitconf-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, ".pairingbuddy", "git-config.json");
  const expected = {
    remote: "origin",
    protected_branches: ["main", "master"],
    branch_template: "{type}/{slug}",
    worktree_root: "worktrees",
    config_globs: [],
    commit: {
      red_commits: true,
      subject_template: "{type}: {subject}",
      require_signature: false,
      conventions: [],
    },
    pr: {
      title_template: "{type}: {summary}",
      base_branch: null,
      publish: "pr",
      stack_depth: 3,
      lint: {},
      conventions: [],
    },
  };

  const config = loadGitConfig(root);

  assert.deepEqual(config, expected, "returned config equals the defaults");
  assert.ok(existsSync(file), "git-config.json was written on first use");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), expected, "written file holds the defaults");
  assert.deepEqual(DEFAULTS, expected, "DEFAULTS export equals the defaults");
});

test("existing-file-never-overwritten", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gitconf-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".pairingbuddy");
  const file = join(dir, "git-config.json");
  const edited =
    '{\n' +
    '\t"remote":   "upstream",\n' +
    '\t"protected_branches": ["release"],\n' +
    '\t"team_note": "kept by the human",\n' +
    '\t"commit": { "red_commits": false, "subject_template": "{subject}" }\n' +
    '}';
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, edited);

  const config = loadGitConfig(root);

  assert.equal(config.remote, "upstream", "returned remote is the human's value");
  assert.deepEqual(config.protected_branches, ["release"], "returned protected_branches is the human's value");
  assert.equal(config.commit.red_commits, false, "returned nested commit.red_commits is the human's value");
  assert.equal(config.team_note, "kept by the human", "unknown key is preserved in the returned config");
  assert.equal(readFileSync(file, "utf8"), edited, "file bytes are unchanged after loading");
});

function makeRoot(t) {
  const root = mkdtempSync(join(tmpdir(), "gitconf-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeConfig(t, contents) {
  const root = makeRoot(t);
  const dir = join(root, ".pairingbuddy");
  const file = join(dir, "git-config.json");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, contents);
  return { root, file };
}

test("malformed-json-refused", (t) => {
  const malformed = '{\n  "remote": "upstream",\n  "protected_branches": ["main"\n';
  const { root, file } = writeConfig(t, malformed);

  assert.throws(
    () => loadGitConfig(root),
    (err) => err instanceof Error && err.message.includes("git-config.json") && err.message.includes("not valid JSON"),
    "malformed JSON is refused with a parse-specific message naming the file",
  );
  assert.equal(readFileSync(file, "utf8"), malformed, "malformed file is left byte-identical");
});

test("wrong-typed-field-refused", (t) => {
  const wrongType = '{\n  "remote": "upstream",\n  "protected_branches": "main"\n}\n';
  const { root, file } = writeConfig(t, wrongType);

  assert.throws(
    () => loadGitConfig(root),
    (err) => err instanceof Error && err.message.includes("git-config.json") && err.message.includes("protected_branches"),
    "a wrong-typed known field is refused with a message naming the file and the field",
  );
  assert.equal(readFileSync(file, "utf8"), wrongType, "wrong-typed file is left byte-identical");
});

// Scenario: worktree-root-default.
test("missing-worktree-root-reads-as-worktrees", (t) => {
  const { root } = writeConfig(t, '{\n  "remote": "upstream"\n}\n');

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, "worktrees", "a git-config.json without worktree_root reads as worktrees");
  assert.equal(config.remote, "upstream", "the human's other fields are still read");
});

test("no-second-defaults-table", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gitconf-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const config = loadGitConfig(root);

  assert.deepEqual(config, DEFAULTS, "first use returns exactly DEFAULTS, so no field lives in another table");
});

test("explicit-worktree-root-overrides-the-default", (t) => {
  const { root } = writeConfig(t, '{\n  "worktree_root": "trees"\n}\n');

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, "trees", "a worktree_root set to trees loads as trees, not the default");
});

test("bootstrapped-config-holds-worktree-root-worktrees", (t) => {
  const root = makeRoot(t);
  const file = join(root, ".pairingbuddy", "git-config.json");

  loadGitConfig(root);

  assert.equal(JSON.parse(readFileSync(file, "utf8")).worktree_root, "worktrees", "the freshly bootstrapped git-config.json holds worktree_root worktrees");
});

// Scenario: worktree-root-resolution.
test("relative-worktree-root-resolves-under-the-repo-root", (t) => {
  const root = makeRoot(t);

  const resolved = resolveWorktreeRoot("worktrees", root);

  assert.equal(resolved, join(root, "worktrees"), "a relative worktree_root worktrees resolves to <repo root>/worktrees");
});

test("absolute worktree_root is accepted as is", (t) => {
  const root = makeRoot(t);
  const absolute = join(makeRoot(t), "elsewhere", "trees");

  const resolved = resolveWorktreeRoot(absolute, root);

  assert.equal(resolved, absolute, "an absolute worktree_root resolves to that same absolute path, not under the repo root");
});

test("outside repo worktree_root is normalised to an absolute path", (t) => {
  const parent = makeRoot(t);
  const root = join(parent, "repo");

  const resolved = resolveWorktreeRoot("../wt", root);

  assert.equal(resolved, join(parent, "wt"), "a worktree_root of ../wt resolves to the sibling folder outside the repo");
  assert.ok(isAbsolute(resolved), "the resolved path is absolute");
  assert.ok(!resolved.split(sep).includes(".."), "the resolved path holds no .. segments");
});

test("trailing slash and dot segments resolve to the same path", (t) => {
  const root = makeRoot(t);

  const plain = resolveWorktreeRoot("worktrees", root);
  const trailingSlash = resolveWorktreeRoot("worktrees/", root);
  const dotSegment = resolveWorktreeRoot("./worktrees", root);

  assert.equal(trailingSlash, plain, "worktrees/ resolves to the same path as worktrees");
  assert.equal(dotSegment, plain, "./worktrees resolves to the same path as worktrees");
});

// Scenario: worktree-root-normalised-on-read.
test("loading normalises a worktree_root outside the repo to an absolute path", (t) => {
  const parent = makeRoot(t);
  const root = join(parent, "repo");
  mkdirSync(join(root, ".pairingbuddy"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "git-config.json"), '{ "worktree_root": "../wt" }\n');

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, join(parent, "wt"), "../wt loads as the absolute sibling folder");
});

test("loading tidies a worktree_root inside the repo and keeps it relative", (t) => {
  const { root } = writeConfig(t, '{ "worktree_root": "./trees/" }\n');

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, "trees", "./trees/ loads as trees");
});

test("loading refuses a worktree_root that names the repo root", (t) => {
  for (const value of ["", "."]) {
    const { root } = writeConfig(t, JSON.stringify({ worktree_root: value }));

    assert.throws(() => loadGitConfig(root), (err) => err.message.includes("worktree_root"), `worktree_root ${JSON.stringify(value)} is refused, naming the field`);
  }
});

function gitIn(root) {
  return (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, stdio: "ignore" });
}

function initRepo(root) {
  const git = gitIn(root);
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "init");
}

function initRepoWithWorktreeIn(root, folder) {
  initRepo(root);
  gitIn(root)("worktree", "add", "-q", "-b", "feature", join(folder, "feature"));
}

// Scenario: gitignore-bootstrap.
test("default-root-adds-exclude-entry-and-leaves-gitignore", (t) => {
  const root = makeRoot(t);
  initRepo(root);
  const ignoreFile = join(root, ".gitignore");
  writeFileSync(ignoreFile, "node_modules/\n");
  const excludeFile = join(root, ".git", "info", "exclude");

  loadGitConfig(root);

  const excludeLines = readFileSync(excludeFile, "utf8").split("\n");
  assert.ok(excludeLines.includes("worktrees/"), "bootstrapping with the default worktree_root adds a worktrees/ line to info/exclude");
  assert.equal(readFileSync(ignoreFile, "utf8"), "node_modules/\n", ".gitignore keeps its exact bytes");
});

test("exclude gets worktrees entry and no gitignore is created when missing", (t) => {
  const root = makeRoot(t);
  initRepo(root);
  const ignoreFile = join(root, ".gitignore");
  const excludeFile = join(root, ".git", "info", "exclude");

  loadGitConfig(root);

  assert.equal(existsSync(ignoreFile), false, "bootstrapping creates no .gitignore when the repo has none");
  assert.ok(
    readFileSync(excludeFile, "utf8").split("\n").includes("worktrees/"),
    "the worktrees/ entry goes to info/exclude",
  );
});

test("gitignore entry written once across two bootstraps", (t) => {
  const root = makeRoot(t);
  initRepo(root);
  const configFile = join(root, ".pairingbuddy", "git-config.json");
  loadGitConfig(root);
  rmSync(configFile);

  loadGitConfig(root);

  assert.ok(existsSync(configFile), "the second bootstrap wrote git-config.json again");
  const entries = readFileSync(join(root, ".git", "info", "exclude"), "utf8")
    .split("\n")
    .filter((line) => line === "worktrees/");
  assert.equal(entries.length, 1, "two bootstraps leave exactly one worktrees/ line in info/exclude");
  assert.equal(existsSync(join(root, ".gitignore")), false, "no .gitignore is created");
});

test("existing gitignore trailing slash worktrees entry not duplicated", (t) => {
  for (const content of ["tmp/\nworktrees/\n", "tmp/\n/worktrees\n", "tmp/\nworktrees\n", "tmp/\n/worktrees/\n"]) {
    const root = makeRoot(t);
    initRepo(root);
    const excludeFile = join(root, ".git", "info", "exclude");
    writeFileSync(excludeFile, content);

    loadGitConfig(root);

    assert.equal(
      readFileSync(excludeFile, "utf8"),
      content,
      `an info/exclude that already holds the worktrees entry in the form ${JSON.stringify(content)} is left byte-for-byte unchanged`,
    );
    assert.equal(existsSync(join(root, ".gitignore")), false, "no .gitignore is created");
  }
});

test("existing gitignore anchored worktrees entry not duplicated", (t) => {
  const root = makeRoot(t);
  initRepo(root);
  const content = "/worktrees\ndist/\n";
  writeFileSync(join(root, ".gitignore"), content);
  const excludeFile = join(root, ".git", "info", "exclude");
  const excludeBefore = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : "";

  loadGitConfig(root);

  assert.equal(
    readFileSync(join(root, ".gitignore"), "utf8"),
    content,
    "a tracked .gitignore that already holds /worktrees is left unchanged",
  );
  const excludeAfter = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : "";
  assert.equal(excludeAfter, excludeBefore, "info/exclude gets no duplicate worktrees entry");
});

test("existing gitignore content kept and newline added before entry", (t) => {
  const root = makeRoot(t);
  initRepo(root);
  const excludeFile = join(root, ".git", "info", "exclude");
  writeFileSync(excludeFile, "node_modules/\ndist/");

  loadGitConfig(root);

  assert.equal(
    readFileSync(excludeFile, "utf8"),
    "node_modules/\ndist/\nworktrees/\n",
    "the existing info/exclude lines are kept, a newline separates them from the new worktrees/ entry",
  );
});

test("adopted root creates a gitignore holding only that root", (t) => {
  const root = makeRoot(t);
  initRepoWithWorktreeIn(root, "trees");
  const ignoreFile = join(root, ".gitignore");
  writeFileSync(ignoreFile, "node_modules/\n");

  loadGitConfig(root);

  const entries = readFileSync(join(root, ".git", "info", "exclude"), "utf8")
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"));
  assert.deepEqual(entries, ["trees/"], "a bootstrap that adopts a non-default root writes only that root to info/exclude, no default worktrees/ entry");
  assert.equal(readFileSync(ignoreFile, "utf8"), "node_modules/\n", ".gitignore keeps its exact bytes");
});

test("outside repo worktree is not adopted and not ignored", (t) => {
  const root = makeRoot(t);
  const outside = makeRoot(t);
  initRepo(root);
  gitIn(root)("worktree", "add", "-q", "-b", "feature", join(outside, "feature"));

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, "worktrees", "a worktree outside the repo is not adopted, so the bootstrap keeps the default");
  const entries = readFileSync(join(root, ".git", "info", "exclude"), "utf8")
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"));
  assert.deepEqual(entries, ["worktrees/"], "the bootstrap excludes only its own worktrees/ folder, never the outside worktree's folder");
  assert.ok(!existsSync(join(root, ".gitignore")), "the bootstrap leaves .gitignore untouched");
});

test("loading accepts an absolute worktree_root and writes no gitignore entry", (t) => {
  const absolute = join(makeRoot(t), "elsewhere", "trees");
  const { root } = writeConfig(t, JSON.stringify({ worktree_root: absolute }));
  initRepo(root);
  const excludeFile = join(root, ".git", "info", "exclude");
  const excludeBefore = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : "";

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, absolute, "an absolute worktree_root passes validation and loads as that same path");
  assert.ok(!existsSync(join(root, ".gitignore")), "no .gitignore entry is written for a worktree_root outside the repo");
  const excludeAfter = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : "";
  assert.equal(excludeAfter, excludeBefore, "no info/exclude entry is written for a worktree_root outside the repo");
});

test("loading accepts a ../ worktree_root and writes no gitignore entry", (t) => {
  const parent = makeRoot(t);
  const root = join(parent, "repo");
  mkdirSync(join(root, ".pairingbuddy"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "git-config.json"), '{ "worktree_root": "../wt" }\n');

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, join(parent, "wt"), "a ../ worktree_root passes validation and loads as the absolute sibling folder");
  assert.ok(!existsSync(join(root, ".gitignore")), "no .gitignore entry is written for a worktree_root outside the repo");
});

// Scenario: worktree-root-adoption.
test("adopts an existing worktrees folder", (t) => {
  const root = makeRoot(t);
  initRepoWithWorktreeIn(root, "trees");

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, "trees", "the bootstrapped worktree_root is the folder git already lists as holding a worktree");
  assert.equal(
    JSON.parse(readFileSync(join(root, ".pairingbuddy", "git-config.json"), "utf8")).worktree_root,
    "trees",
    "the written git-config.json holds the adopted folder",
  );
});

test("no existing folder falls back to worktrees", (t) => {
  const root = makeRoot(t);
  initRepo(root);

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, "worktrees", "with no existing worktrees folder the worktree_root stays worktrees");
  assert.equal(
    JSON.parse(readFileSync(join(root, ".pairingbuddy", "git-config.json"), "utf8")).worktree_root,
    "worktrees",
    "the written git-config.json holds the default",
  );
});

// Scenario: coding-skill-guidance.
function bootstrapSection() {
  const skill = readFileSync(new URL("../../skills/coding/SKILL.md", import.meta.url), "utf8");
  const start = skill.indexOf("### Bootstrap git-config.json");
  const end = skill.indexOf("### State File Management");
  return start === -1 || end === -1 ? "" : skill.slice(start, end);
}

test("skill names worktree_root and the auto gitignore entry", () => {
  const section = bootstrapSection();

  assert.ok(section.includes("worktree_root"), "the git-config bootstrap section of the coding skill names worktree_root");
  assert.ok(section.includes("worktrees/"), "the bootstrap section names the worktrees/ entry");
  const entryLine = section.split("\n").find((line) => line.includes("worktrees/") && /exclude/i.test(line));
  assert.ok(entryLine, "the bootstrap section has a line that says the worktrees/ entry goes into the local exclude file");
  assert.match(entryLine, /info\/exclude/, "the exclude line names the repo's info/exclude file");
  assert.match(entryLine, /\bauto\b/i, "the exclude line says the entry is written under auto");
  assert.match(entryLine, /without asking/i, "the exclude line says the entry is written without asking");
  assert.doesNotMatch(section, /worktrees\/[^\n]*\.gitignore|\.gitignore[^\n]*worktrees\//, "the bootstrap section no longer says the worktrees/ entry goes into .gitignore");
});

test("skill tells session to adopt a docs stated worktree location", () => {
  const section = bootstrapSection();

  const docsLine = section.split("\n").find((line) => line.includes("worktree_root") && /docs|CONTRIBUTING|CLAUDE\.md/.test(line));
  assert.ok(docsLine, "the bootstrap section has a line that ties worktree_root to the repo's docs");
  assert.match(docsLine, /adopt|record/i, "the docs line tells the session to adopt or record the worktree location it finds");
});

// Scenario: bootstrap-leaves-tree-clean.
test("bootstrap leaves git status clean", (t) => {
  const root = makeRoot(t);
  initRepo(root);
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  const git = gitIn(root);
  git("add", ".gitignore");
  git("commit", "-q", "-m", "add gitignore");

  loadGitConfig(root);
  git("worktree", "add", "-q", "-b", "feature", join("worktrees", "feature"));

  const status = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy"));
  assert.deepEqual(status, [], "git status lists nothing outside .pairingbuddy/ after the bootstrap and a worktree under worktrees/");
});

// Scenario: bootstrap-family-and-edges.
test("linked worktree root writes the exclude entry to the common exclude file", (t) => {
  const main = makeRoot(t);
  initRepo(main);
  const linked = join(makeRoot(t), "linked");
  gitIn(main)("worktree", "add", "-q", "-b", "feature", linked);

  loadGitConfig(linked);

  const commonExclude = join(main, ".git", "info", "exclude");
  assert.ok(
    readFileSync(commonExclude, "utf8").split("\n").includes("worktrees/"),
    "the worktrees/ entry lands in the common info/exclude of the main repo",
  );
  assert.equal(existsSync(join(linked, ".git", "info", "exclude")), false, "the linked worktree has no exclude file of its own");
  assert.equal(existsSync(join(linked, ".gitignore")), false, "no .gitignore is created in the linked worktree");
});

test("non git root bootstrap writes config and no gitignore", (t) => {
  const root = makeRoot(t);

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, DEFAULTS.worktree_root, "the returned config holds the default worktree_root");
  assert.equal(existsSync(join(root, ".pairingbuddy", "git-config.json")), true, "git-config.json is written");
  assert.equal(existsSync(join(root, ".gitignore")), false, "no .gitignore is created outside a git repo");
  assert.equal(existsSync(join(root, ".git")), false, "no .git folder is created, so no exclude file exists");
});

test("read git config on a missing file refuses and writes no exclude entry", (t) => {
  const root = makeRoot(t);
  initRepo(root);
  const excludeFile = join(root, ".git", "info", "exclude");
  const excludeBefore = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : null;

  assert.throws(() => readGitConfig(root), (err) => err instanceof GitConfigRefused, "reading a missing git-config.json refuses");

  const excludeAfter = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : null;
  assert.equal(excludeAfter, excludeBefore, "the exclude file is untouched by the read");
  assert.equal(existsSync(join(root, ".pairingbuddy", "git-config.json")), false, "the read does not create git-config.json");
  assert.equal(existsSync(join(root, ".gitignore")), false, "the read creates no .gitignore");
});

test("concurrent bootstrap loser adds no exclude entry", (t) => {
  const root = makeRoot(t);
  initRepo(root);
  const excludeFile = join(root, ".git", "info", "exclude");
  const excludeBefore = readFileSync(excludeFile, "utf8");
  const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const winnerFile = join(root, ".pairingbuddy", "git-config.json");
  const shimDir = mkdtempSync(join(tmpdir(), "git-shim-"));
  t.after(() => rmSync(shimDir, { recursive: true, force: true }));
  // The shim plays the other process: on the worktree listing, which the bootstrap runs before it writes, it wins the race.
  const shim = `#!/bin/sh\nif [ "$1" = "worktree" ] && [ ! -e "${winnerFile}" ]; then\n  mkdir -p "$(dirname "${winnerFile}")"\n  printf '{"worktree_root":"winner-trees"}\\n' > "${winnerFile}"\nfi\nexec "${realGit}" "$@"\n`;
  writeFileSync(join(shimDir, "git"), shim, { mode: 0o755 });
  const originalPath = process.env.PATH;
  process.env.PATH = `${shimDir}:${originalPath}`;
  t.after(() => {
    process.env.PATH = originalPath;
  });

  const config = loadGitConfig(root);

  assert.equal(config.worktree_root, "winner-trees", "the loser returns the config the winner wrote");
  assert.equal(readFileSync(excludeFile, "utf8"), excludeBefore, "the loser adds no entry to the exclude file");
  assert.equal(existsSync(join(root, ".gitignore")), false, "the loser creates no .gitignore");
});
