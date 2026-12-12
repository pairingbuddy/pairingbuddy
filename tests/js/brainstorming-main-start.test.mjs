import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Tests that still throw "not implemented" are placeholders until implement-tests writes the real check.

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

test("brainstorming skill file exists with name and description", () => {
  const path = join(ROOT, "skills", "brainstorming", "SKILL.md");

  assert.ok(existsSync(path), "skills/brainstorming/SKILL.md does not exist");
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(path, "utf8"));
  assert.ok(frontmatter, "skills/brainstorming/SKILL.md has no frontmatter");
  assert.match(frontmatter[1], /^name:\s*brainstorming\s*$/m, "the frontmatter does not name the skill brainstorming");
  assert.match(frontmatter[1], /^description:\s*\S+/m, "the frontmatter has no description");
});

test("brainstorming skill is defined in skill config", () => {
  const yaml = readFileSync(join(ROOT, "contracts", "skill-config.yaml"), "utf8");

  const block = /^ {2}brainstorming:\n((?: {4,}.*\n|\n)*)/m.exec(yaml);

  assert.ok(block, "contracts/skill-config.yaml does not define a brainstorming skill");
  assert.match(block[1], /^ {4}category: \S+\s*$/m, "the brainstorming skill has no category");
  assert.match(block[1], /heading: "## /, "the brainstorming skill lists no sections");
});

test("brainstorming skill keeps the brainstorm requirements behaviour", () => {
  const skill = readFileSync(join(ROOT, "skills", "brainstorming", "SKILL.md"), "utf8");
  const agent = readFileSync(join(ROOT, "agents", "brainstorm-requirements.md"), "utf8");
  const carried = [
    "Socratic",
    "MoSCoW",
    "plan-config.json",
    ".pairingbuddy/plan/plan-requirements.json",
    "spike | ask_stakeholder | defer",
    "must | should | could",
    '"skip"',
  ];

  for (const phrase of carried) {
    assert.ok(agent.includes(phrase), `the agent no longer carries "${phrase}", so this check is stale`);
    assert.ok(skill.includes(phrase), `skills/brainstorming/SKILL.md does not carry over "${phrase}" from the agent`);
  }
  for (const key of ["summary", "requirements", "constraints", "unknowns"]) {
    assert.ok(skill.includes(`"${key}"`), `the skill output shape lacks the plan-requirements key "${key}"`);
  }
});

test("brainstorm requirements agent file still exists", () => {
  const path = join(ROOT, "agents", "brainstorm-requirements.md");

  assert.ok(existsSync(path), "agents/brainstorm-requirements.md does not exist, so old callers lose the agent");
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(path, "utf8"));
  assert.ok(frontmatter, "agents/brainstorm-requirements.md has no frontmatter");
  assert.match(frontmatter[1], /^name:\s*brainstorm-requirements\s*$/m, "the frontmatter does not name the agent brainstorm-requirements");
});

test("brainstorm requirements agent still registered", () => {
  const config = readFileSync(join(ROOT, "contracts", "agent-config.yaml"), "utf8");
  const plugin = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "plugin.json"), "utf8"));

  assert.match(config, /^ {2}brainstorm-requirements:\s*$/m, "contracts/agent-config.yaml no longer defines brainstorm-requirements");
  assert.ok(
    plugin.agents.includes("./agents/brainstorm-requirements.md"),
    ".claude-plugin/plugin.json no longer registers agents/brainstorm-requirements.md",
  );
});

test("planning skill curates guidance in main context", () => {
  const skill = readFileSync(join(ROOT, "skills", "planning", "SKILL.md"), "utf8");

  assert.match(
    skill,
    /^\d+\. Load the `curating-guidance` skill and run it in the main context/m,
    "skills/planning/SKILL.md does not have a step that loads the curating-guidance skill and runs it in the main context",
  );
  assert.match(
    skill,
    /^human_guidance = _curate_guidance_in_main\(/m,
    "skills/planning/SKILL.md does not curate guidance through _curate_guidance_in_main in its fresh plan flow",
  );
  assert.doesNotMatch(skill, /curate_guidance\(/, "skills/planning/SKILL.md still invokes the curate_guidance agent");
  assert.doesNotMatch(skill, /pairingbuddy:curate-guidance/, "skills/planning/SKILL.md still names the curate-guidance agent");
});

test("planning skill brainstorms in main context", () => {
  const skill = readFileSync(join(ROOT, "skills", "planning", "SKILL.md"), "utf8");

  assert.match(
    skill,
    /^\d+\. Load the `brainstorming` skill and run it in the main context/m,
    "skills/planning/SKILL.md does not have a step that loads the brainstorming skill and runs it in the main context",
  );
  assert.match(
    skill,
    /^\d+\. Delete all `\.pairingbuddy\/plan\/\*\.json`[^\n]*\n(?:[\s\S]*\n)?\d+\. Load the `brainstorming` skill and run it in the main context/m,
    "skills/planning/SKILL.md does not run the brainstorming step after the cleanup step that deletes the plan JSON",
  );
  assert.match(
    skill,
    /^plan_requirements = _brainstorm_in_main\(/m,
    "skills/planning/SKILL.md does not brainstorm requirements through _brainstorm_in_main in its fresh plan flow",
  );
  assert.doesNotMatch(skill, /brainstorm_requirements\(/, "skills/planning/SKILL.md still invokes the brainstorm_requirements agent");
  assert.doesNotMatch(skill, /pairingbuddy:brainstorm-requirements/, "skills/planning/SKILL.md still names the brainstorm-requirements agent");
});

test("planning skill opens plan run after brainstorm", () => {
  const skill = readFileSync(join(ROOT, "skills", "planning", "SKILL.md"), "utf8");

  assert.match(
    skill,
    /^\d+\. Load the `brainstorming` skill and run it in the main context[^\n]*\n(?:[\s\S]*\n)?\d+\. Run `pb run open --kind plan`/m,
    "skills/planning/SKILL.md does not have a step that runs `pb run open --kind plan` after the brainstorming step",
  );
  assert.match(
    skill,
    /^plan_requirements = _brainstorm_in_main\([^\n]*\n(?:(?:#[^\n]*)?\n)*_open_plan_run\([^\n]*\n(?:(?:#[^\n]*)?\n)*plan_architecture = solidify_architecture\(/m,
    "skills/planning/SKILL.md does not open the plan run through _open_plan_run between the brainstorm and the architecture step of its fresh plan flow",
  );
});

test("plan command points to main context start", () => {
  const command = readFileSync(join(ROOT, "commands", "plan.md"), "utf8");
  const skill = readFileSync(join(ROOT, "skills", "planning", "SKILL.md"), "utf8");

  assert.match(command, /Load the skill `pairingbuddy:planning`/, "commands/plan.md does not load the pairingbuddy:planning skill");
  assert.doesNotMatch(command, /brainstorm-requirements|curate-guidance/, "commands/plan.md names an agent instead of leaving the start to the planning skill");
  assert.match(
    skill,
    /^\d+\. Load the `curating-guidance` skill and run it in the main context[^\n]*\n(?:[\s\S]*\n)?\d+\. Load the `brainstorming` skill and run it in the main context[^\n]*\n(?:[\s\S]*\n)?\d+\. Run `pb run open --kind plan`/m,
    "the planning skill that /pairingbuddy:plan loads does not describe the main-context start (curate, brainstorm, open plan run)",
  );
});

test("run open kind plan opens a plan run", (t) => {
  const git = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
  };
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pb-plan-open-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "feature/x");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "T");
  git(root, "config", "commit.gpgsign", "false");
  writeFileSync(join(root, "README.md"), "x\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "init");
  mkdirSync(join(root, ".pairingbuddy"));
  const config = { runners: { pytest: { command: "pytest", test_directory: "tests", run_args: [] } }, default_runner: "pytest" };
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), JSON.stringify(config));

  const r = spawnSync("node", [join(ROOT, "cli", "pb.mjs"), "run", "open", "--kind", "plan"], { cwd: root, encoding: "utf8" });

  assert.equal(r.status, 0, `pb run open --kind plan failed: ${r.stderr}`);
  assert.equal(JSON.parse(r.stdout).kind, "plan", "pb run open does not report the plan kind");
  const ledger = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
  assert.equal(ledger.kind, "plan", "the ledger does not record the plan kind");
});

test("run open usage lists plan kind", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pb-plan-usage-")));
  const rejected = "not-a-kind";

  const r = spawnSync("node", [join(ROOT, "cli", "pb.mjs"), "run", "open", "--kind", rejected], { cwd: root, encoding: "utf8" });
  rmSync(root, { recursive: true, force: true });

  assert.notEqual(r.status, 0, "pb run open accepted a kind that does not exist");
  const usage = /pb run open --kind ([^\s]+)/.exec(`${r.stderr}\n${r.stdout}`);
  assert.ok(usage, `pb run open did not print its usage for a wrong kind: ${r.stderr}${r.stdout}`);
  assert.ok(usage[1].split("|").includes("plan"), `the run open usage does not list plan among its kinds: ${usage[1]}`);
});
