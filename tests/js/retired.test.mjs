import { test } from "node:test";
import assert from "node:assert/strict";

test("ask human planted in a skill is reported with its path", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "skills/coding/SKILL.md": "Step 4: call `_ask_human(question)` and wait.\n",
    "skills/planning/SKILL.md": "Ask the human through pb.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings,
    [{ rule: "ask-human", path: "skills/coding/SKILL.md" }],
    "only the file that holds _ask_human is reported, with its path",
  );
});

test("files without ask human produce no finding", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "skills/coding/SKILL.md": "Ask the human through pb and wait.\n",
    "skills/planning/SKILL.md": "Ask human is a phrase, not the retired call.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(findings, [], "no file holds _ask_human, so nothing is reported");
});

test("solo env planted in a skill agent or tests file is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "skills/coding/SKILL.md": "Check PAIRINGBUDDY_SOLO before asking.\n",
    "agents/write-code.md": "If PAIRINGBUDDY_SOLO is set, skip the question.\n",
    "tests/test_something.py": "os.environ['PAIRINGBUDDY_SOLO'] = '1'\n",
    "skills/planning/SKILL.md": "Ask the human through pb.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings,
    [
      { rule: "solo-env", path: "skills/coding/SKILL.md" },
      { rule: "solo-env", path: "agents/write-code.md" },
      { rule: "solo-env", path: "tests/test_something.py" },
    ],
    "each skill, agent and tests file that holds PAIRINGBUDDY_SOLO is reported with its path",
  );
});

test("solo env in the solo script and hooks is allowed", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "scripts/solo-buddy.sh": 'export PAIRINGBUDDY_SOLO=1\nexec claude "$@"\n',
    "hooks/session-start.sh": 'if [ -n "$PAIRINGBUDDY_SOLO" ]; then echo solo; fi\n',
    "hooks/lib/solo.mjs": "export const solo = process.env.PAIRINGBUDDY_SOLO;\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings,
    [],
    "PAIRINGBUDDY_SOLO in the solo script and under hooks/ is allowed, so nothing is reported",
  );
});

test("ask user question in an agent file is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "agents/write-code.md": "Use AskUserQuestion when the spec is unclear.\n",
    "agents/review-code.md": "Return findings as JSON.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings,
    [{ rule: "ask-user-question", path: "agents/write-code.md" }],
    "only the agent file that holds AskUserQuestion is reported, with its path",
  );
});

test("ask user question outside agents is not reported by this rule", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "skills/coding/SKILL.md": "Use AskUserQuestion to ask the human.\n",
    "docs/notes.md": "AskUserQuestion was removed from agents.\n",
    "agents/write-code.md": "Return findings as JSON.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "ask-user-question"),
    [],
    "AskUserQuestion in a skill or a doc is not reported by the agent-only rule",
  );
});

test("human review heading in an agent or skill is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "skills/coding/SKILL.md": "### Step 3: Human Review\n\nShow the diff.\n",
    "agents/write-code.md": "## Human Review\n\nWait for the human.\n",
    "skills/planning/SKILL.md": "## Review\n\nReturn findings.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "human-review-heading"),
    [
      { rule: "human-review-heading", path: "skills/coding/SKILL.md" },
      { rule: "human-review-heading", path: "agents/write-code.md" },
    ],
    "each agent and skill with a Human Review heading is reported with its path",
  );
});

test("solo mode heading in an agent or skill is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "skills/coding/SKILL.md": "## Solo Mode\n\nRun without asking.\n",
    "agents/write-code.md": "### Step 2: Solo Mode\n\nSkip the question.\n",
    "skills/planning/SKILL.md": "## Planning\n\nAsk the human through pb.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "solo-mode-heading"),
    [
      { rule: "solo-mode-heading", path: "skills/coding/SKILL.md" },
      { rule: "solo-mode-heading", path: "agents/write-code.md" },
    ],
    "each agent and skill with a Solo Mode heading is reported with its path",
  );
});

test("heading words in running prose are not reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "skills/coding/SKILL.md": "The old Human Review step is gone.\n\nSolo Mode was removed too.\n",
    "agents/write-code.md": "Do not add a ## Human Review section or a # Solo Mode section.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter(
      (finding) => finding.rule === "human-review-heading" || finding.rule === "solo-mode-heading",
    ),
    [],
    "Human Review and Solo Mode in running prose, not at the start of a heading line, are not reported",
  );
});

test("python fence in an orchestrator skill is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const fence = "```python\nresult = _run()\n```\n";
  const files = {
    "skills/coding/SKILL.md": `Step 1.\n\n${fence}`,
    "skills/planning/SKILL.md": `Step 1.\n\n${fence}`,
    "skills/designing-ux/SKILL.md": `Step 1.\n\n${fence}`,
    "skills/writing-tests/SKILL.md": "No fences here.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "python-fence"),
    [
      { rule: "python-fence", path: "skills/coding/SKILL.md" },
      { rule: "python-fence", path: "skills/planning/SKILL.md" },
      { rule: "python-fence", path: "skills/designing-ux/SKILL.md" },
    ],
    "each orchestrator skill with a python fence is reported with its path",
  );
});

test("bash and json fences in orchestrator skills and python in reference skills pass", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "skills/coding/SKILL.md": "Run:\n\n```bash\npb status\n```\n\n```json\n{\"ok\": true}\n```\n",
    "skills/planning/SKILL.md": "```bash\npb plan\n```\n",
    "skills/designing-ux/SKILL.md": "```json\n{}\n```\n",
    "skills/writing-tests/SKILL.md": "```python\ndef test_x():\n    assert True\n```\n",
    "skills/writing-code/reference.md": "```python\nprint('example')\n```\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "python-fence"),
    [],
    "bash and json fences in orchestrator skills and python fences in reference skills are not reported",
  );
});

test("gh pr create planted in solo buddy is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "scripts/solo-buddy.sh": 'claude "$@"\ngh pr create --fill\n',
    "scripts/other.sh": "gh pr create --fill\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "solo-buddy-pr"),
    [{ rule: "solo-buddy-pr", path: "scripts/solo-buddy.sh" }],
    "gh pr create in the solo script is reported with its path",
  );
});

test("gh pr create elsewhere is not this rule and solo buddy without it passes", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "scripts/solo-buddy.sh": 'export PAIRINGBUDDY_SOLO=1\nexec claude "$@"\n',
    "scripts/other.sh": "gh pr create --fill\n",
    "docs/release.md": "Run gh pr create to open the release PR.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "solo-buddy-pr"),
    [],
    "gh pr create in another file is not reported, and the solo script without it passes",
  );
});

test("commit changes agent file in the file list is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "agents/commit-changes.md": "Commit the staged changes.\n",
    "agents/write-code.md": "Return findings as JSON.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "commit-changes-agent"),
    [{ rule: "commit-changes-agent", path: "agents/commit-changes.md" }],
    "the commit-changes agent file is reported with its path, other agents are not",
  );
});

test("commit changes entry in the agent config or plugin registration is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "contracts/agent-config.yaml":
      "agents:\n  write-code:\n    description: Writes code.\n  commit-changes:\n    description: Commits.\n",
    ".claude-plugin/plugin.json":
      '{\n  "agents": [\n    "./agents/write-code.md",\n    "./agents/commit-changes.md"\n  ]\n}\n',
    "contracts/skill-config.yaml": "skills:\n  coding:\n    description: Codes.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "commit-changes-agent"),
    [
      { rule: "commit-changes-agent", path: "contracts/agent-config.yaml" },
      { rule: "commit-changes-agent", path: ".claude-plugin/plugin.json" },
    ],
    "the agent config and the plugin registration that name commit-changes are each reported with their path",
  );
});

test("file list without the commit changes agent produces no finding", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "agents/write-code.md": "Return findings as JSON.\n",
    "agents/write-tests.md": "Write the failing test.\n",
    "contracts/agent-config.yaml": "agents:\n  write-code:\n    description: Writes code.\n",
    ".claude-plugin/plugin.json": '{\n  "agents": [\n    "./agents/write-code.md"\n  ]\n}\n',
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "commit-changes-agent"),
    [],
    "a file list, agent config and plugin registration without commit-changes produce no finding",
  );
});

test("a longer name that contains commit changes is not the retired agent", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "contracts/agent-config.yaml": "agents:\n  pre-commit-changes:\n    description: Checks.\n",
    ".claude-plugin/plugin.json": '{\n  "agents": [\n    "./agents/pre-commit-changes.md"\n  ]\n}\n',
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "commit-changes-agent"),
    [],
    "pre-commit-changes is a different name and is not reported",
  );
});

test("a near miss of the solo script path is not the solo script", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "scripts/solo-buddy.sh.bak": "gh pr create --fill\n",
    "old/scripts/solo-buddy.sh": "gh pr create --fill\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "solo-buddy-pr"),
    [],
    "only the exact path scripts/solo-buddy.sh is the solo script",
  );
});

test("no verify planted in a cli file is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "cli/commit.mjs": 'run("git", ["commit", "--no-verify", "-m", message]);\n',
    "cli/status.mjs": 'run("git", ["status"]);\n',
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "no-verify"),
    [{ rule: "no-verify", path: "cli/commit.mjs" }],
    "only the cli file that holds --no-verify is reported, with its path",
  );
});

test("no gpg sign planted in a cli file is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "cli/commit.mjs": 'run("git", ["commit", "--no-gpg-sign", "-m", message]);\n',
    "cli/status.mjs": 'run("git", ["status"]);\n',
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "no-gpg-sign"),
    [{ rule: "no-gpg-sign", path: "cli/commit.mjs" }],
    "only the cli file that holds --no-gpg-sign is reported, with its path",
  );
});

test("git force flag in a cli git invocation is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "cli/publish.mjs": 'run("git", ["push", "--force", "origin", branch]);\n',
    "cli/branch.mjs": 'run("git", ["branch", "--force", name, sha]);\n',
    "cli/status.mjs": 'run("git", ["status"]);\n',
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "git-force"),
    [
      { rule: "git-force", path: "cli/publish.mjs" },
      { rule: "git-force", path: "cli/branch.mjs" },
    ],
    "each cli file with a git invocation carrying --force is reported with its path",
  );
});

test("pb human adopt force flag in cli pb mjs is not reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "cli/pb.mjs":
      '// usage: pb human adopt <id> [--force]\nif (args.includes("--force")) adopt(id, { force: true });\n',
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "git-force"),
    [],
    "the --force of pb human adopt in cli/pb.mjs is not a git invocation and is not reported",
  );
});

test("the same git flags in a test file or doc are ignored", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "tests/js/git.test.mjs":
      'run("git", ["push", "--force"]);\nrun("git", ["commit", "--no-verify", "--no-gpg-sign"]);\n',
    "docs/git.md": "Never run git push --force, git commit --no-verify or --no-gpg-sign.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) =>
      ["no-verify", "no-gpg-sign", "git-force"].includes(finding.rule),
    ),
    [],
    "the git flags outside cli/, in a test file or a doc, are not reported",
  );
});

test("tracker term in a cli file is reported with its path", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "cli/ticket.mjs": 'const KEY = /^JIRA-\\d+$/;\nconsole.log("Open the Jira board");\n',
    "cli/status.mjs": 'console.log("status ok");\n',
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "tracker-term"),
    [{ rule: "tracker-term", path: "cli/ticket.mjs" }],
    "only the cli file that holds a tracker term is reported, with its path",
  );
});

test("tracker term in hooks workflows and a new skill is reported", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "hooks/notify.mjs": 'console.log("Open the Jira board");\n',
    "workflows/ship.mjs": 'const board = "trello";\n',
    "skills/shipping-work/SKILL.md": "Move the card in Asana when done.\n",
    "hooks/clean.mjs": 'console.log("done");\n',
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings
      .filter((finding) => finding.rule === "tracker-term")
      .map((finding) => finding.path)
      .sort(),
    ["hooks/notify.mjs", "skills/shipping-work/SKILL.md", "workflows/ship.mjs"],
    "each hooks, workflows and new skill file that holds a tracker term is reported with its path",
  );
});

test("tracker term in an out of scope path is ignored", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "tests/js/ticket.test.mjs": 'const KEY = "JIRA-1";\n',
    "docs/trackers.md": "We support Jira, Trello and Asana.\n",
    "agents/planner.md": "Create the Jira issue.\n",
    "mod/board.tsx": 'const board = "trello";\n',
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "tracker-term"),
    [],
    "tracker terms outside cli, hooks, workflows and skills are not reported",
  );
});

test("sources with generic wording pass the portability scan", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const files = {
    "cli/ticket.mjs": 'const tracker = config.tracker;\nconsole.log("Open the issue for this ticket");\n',
    "hooks/notify.mjs": 'console.log("Update the ticket in the tracker");\n',
    "workflows/ship.mjs": 'const issue = "issue";\n',
    "skills/shipping-work/SKILL.md": "Move the issue to done in your tracker.\n",
  };

  const findings = scanRetired(files);

  assert.deepEqual(
    findings.filter((finding) => finding.rule === "tracker-term"),
    [],
    "generic words such as issue, ticket and tracker are not tracker terms",
  );
});

test("real tree has no retired patterns and no tracker terms", async () => {
  const { scanRetired } = await import("../../shared-node/retired-rules.mjs");
  const { execFileSync } = await import("node:child_process");
  const { existsSync, readFileSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  // Tracked and untracked files alike, so a planted file is scanned before it is added.
  const listed = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 },
  )
    .toString("utf8")
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(root, path)));
  const ownPath = "tests/js/retired.test.mjs";
  const files = Object.fromEntries(
    listed
      .filter((path) => path !== ownPath)
      .map((path) => [path, readFileSync(join(root, path), "utf8")]),
  );

  const findings = scanRetired(files);

  // Rules whose target is already gone from the tree: not one finding may return.
  // Rules whose target still lingers in older files: the count must equal the
  // allowance exactly, so a removal forces the allowance down and a target put
  // back after another was removed cannot hide under the old allowance.
  const allowedCounts = {
    "no-verify": 1,
    "commit-changes-agent": 3,
    "python-fence": 3,
    "human-review-heading": 15,
    "solo-mode-heading": 16,
    "ask-human": 3,
    "solo-env": 67,
    "ask-user-question": 16,
  };
  const counts = {};
  const paths = {};
  for (const { rule, path } of findings) {
    counts[rule] = (counts[rule] ?? 0) + 1;
    (paths[rule] ??= []).push(path);
  }
  // Each mismatch names its files, so an extra reference is found at once.
  const mismatches = [...new Set([...Object.keys(counts), ...Object.keys(allowedCounts)])]
    .map((rule) => ({
      rule,
      count: counts[rule] ?? 0,
      allowed: allowedCounts[rule] ?? 0,
      files: (paths[rule] ?? []).sort(),
    }))
    .filter(({ count, allowed }) => count !== allowed);

  assert.deepEqual(
    mismatches,
    [],
    "each rule's finding count equals its allowance: none comes back, and a lowered count lowers the allowance",
  );
});
