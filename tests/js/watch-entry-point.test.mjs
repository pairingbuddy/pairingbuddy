// Scenario: the Solo entry point takes a plan file, sets up a worktree and drives a normal session under the auto
// policy through the watcher. Placeholders: each one fails until its case is built.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

import { env, ROOT } from "./cli-repo-fixture.mjs";

const CLI = join(ROOT, "cli", "pb.mjs");

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// A checkout on main holding a committed plan.md, inside a temp dir of its own, so a worktree made beside it goes too.
function makeCheckout() {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "watch-entry-")));
  tempDirs.push(parent);
  const dir = join(parent, "repo");
  mkdirSync(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "plan.md"), "# Plan\n\n- [ ] Task 1: Say hello\n");
  git("add", ".");
  git("commit", "-q", "-m", "seed");
  return { parent, dir, git };
}

// A claude that records where it was started, then ends on an error only the human fixes, so the watcher stops after it.
// Its first `plainEnds` runs end with no error instead, leaving the work unfinished.
function fakeClaude(checkout, { plainEnds = 0 } = {}) {
  const bin = join(checkout.parent, "fake-claude.mjs");
  const log = join(checkout.parent, "claude-calls.log");
  writeFileSync(bin, `import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const branch = execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
const named = process.argv.at(-1).match(/\\S+\\.md/)?.[0];
let plan = null;
try {
  plan = readFileSync(named, "utf8");
} catch {}
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), branch, args: process.argv.slice(2), named, plan }) + "\\n");
if (readFileSync(${JSON.stringify(log)}, "utf8").split("\\n").filter(Boolean).length <= ${plainEnds}) process.exit(0);
const runDir = join(".pairingbuddy", "run");
mkdirSync(runDir, { recursive: true });
writeFileSync(join(runDir, "stop-failure.json"), JSON.stringify({ error: "billing_error", at: new Date().toISOString() }));
`);
  const calls = () => {
    try {
      return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    } catch {
      return [];
    }
  };
  return { command: `${process.execPath} ${bin}`, calls };
}

// The Solo entry point, as the human types it.
function runEntryPoint(checkout, claude, { plan = "plan.md", extra = [] } = {}) {
  return spawnSync(process.execPath, [CLI, "human", "watch", "--plan", plan, "--hours", "1", ...extra], { cwd: checkout.dir, env: env({ PB_CLAUDE_BIN: claude.command, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8", timeout: 30_000 });
}

test("entry point creates a worktree on a new branch and runs the session there", () => {
  const checkout = makeCheckout();
  const claude = fakeClaude(checkout);

  const out = runEntryPoint(checkout, claude);

  const [call] = claude.calls();
  assert.ok(call, `the entry point started no session: ${out.stderr}${out.stdout}`);
  const worktrees = checkout.git("worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length));
  assert.notEqual(call.cwd, checkout.dir, "the session does not run in the main checkout");
  assert.ok(worktrees.includes(call.cwd), `the session's folder ${call.cwd} is a git worktree of the repo`);
  assert.ok(!["", "main", "master"].includes(call.branch), `the session runs on a new branch, not "${call.branch}"`);
  assert.equal(checkout.git("branch", "--show-current"), "main", "the main checkout stays on its branch");
});

test("first claude launch is headless auto with the code command and no skip flag", () => {
  const checkout = makeCheckout();
  const claude = fakeClaude(checkout);
  const pluginDir = join(checkout.parent, "plugin");

  const out = runEntryPoint(checkout, claude, { extra: ["--plugin-dir", pluginDir] });

  const [call] = claude.calls();
  assert.ok(call, `the entry point started no session: ${out.stderr}${out.stdout}`);
  const { args } = call;
  assert.ok(args.includes("-p"), `the session is headless: ${args.join(" ")}`);
  assert.equal(args[args.indexOf("--permission-mode") + 1], "auto", "the session runs under the auto permission mode");
  assert.ok(!args.includes("--dangerously-skip-permissions"), "the session does not skip permission checks");
  assert.ok(!args.includes("--resume"), "the first launch starts a new session");
  assert.equal(args[args.indexOf("--plugin-dir") + 1], pluginDir, "--plugin-dir is passed on");
  assert.match(args.at(-1), /\/pairingbuddy:code\b.*plan\.md/s, "the prompt runs /pairingbuddy:code on the plan");
});

test("watcher resumes the same session with go on when work is left", () => {
  const checkout = makeCheckout();
  const claude = fakeClaude(checkout, { plainEnds: 1 });

  const out = runEntryPoint(checkout, claude);

  const [first, second] = claude.calls();
  assert.ok(second, `the watcher started no second run: ${out.stderr}${out.stdout}`);
  const sessionId = first.args.includes("--session-id") ? first.args[first.args.indexOf("--session-id") + 1] : undefined;
  assert.ok(sessionId, `the first launch names its session, so it can be resumed: ${first.args.join(" ")}`);
  assert.equal(second.args[second.args.indexOf("--resume") + 1], sessionId, `the second run resumes the first session: ${second.args.join(" ")}`);
  assert.equal(second.args.at(-1), "go on", "the resumed session is told to go on");
  assert.equal(second.args[second.args.indexOf("--permission-mode") + 1], "auto", "the resumed session runs under the auto permission mode");
  assert.equal(second.cwd, first.cwd, "the resumed session runs in the same worktree");
});

test("a gitignored plan file is readable from the worktree at the prompt path", () => {
  const checkout = makeCheckout();
  const claude = fakeClaude(checkout);
  const text = "# Night plan\n\n- [ ] Task 1: Say goodnight\n";
  writeFileSync(join(checkout.dir, ".gitignore"), ".pairingbuddy/\ndocs/plans/\n");
  checkout.git("commit", "-q", "-am", "ignore plans");
  mkdirSync(join(checkout.dir, "docs", "plans"), { recursive: true });
  writeFileSync(join(checkout.dir, "docs", "plans", "night.md"), text);

  const out = runEntryPoint(checkout, claude, { plan: "docs/plans/night.md" });

  const [call] = claude.calls();
  assert.ok(call, `the entry point started no session: ${out.stderr}${out.stdout}`);
  assert.ok(call.named, `the prompt names the plan file: ${call.args.at(-1)}`);
  assert.ok(resolve(call.cwd, call.named).startsWith(call.cwd + sep), `the path the prompt names, ${call.named}, is inside the worktree ${call.cwd}`);
  assert.equal(call.plan, text, `the session reads the plan at ${call.named} from its worktree`);
});

test("rerunning the entry point for the same plan reuses its worktree and branch", () => {
  const checkout = makeCheckout();
  const claude = fakeClaude(checkout);
  mkdirSync(join(checkout.dir, ".pairingbuddy"));
  writeFileSync(join(checkout.dir, ".pairingbuddy", "human-guidance.json"), '{"guidance":[]}\n');
  runEntryPoint(checkout, claude);
  const worktree = claude.calls()[0].cwd;
  const inWorktree = (...path) => readFileSync(join(worktree, ...path), "utf8");
  assert.equal(inWorktree(".pairingbuddy", "human-guidance.json"), '{"guidance":[]}\n', "the worktree has the checkout's guidance");
  // The session leaves the worktree on a unit's branch, as pb unit open does, with a ticked task and an answer of its own.
  checkout.git("-C", worktree, "switch", "-q", "-c", "feat/unit");
  const ticked = "# Plan\n\n- [x] Task 1: Say hello\n";
  const answered = '{"guidance":[{"feedback":"answered in the night"}]}\n';
  writeFileSync(join(worktree, "plan.md"), ticked);
  checkout.git("-C", worktree, "commit", "-q", "-am", "tick the task");
  writeFileSync(join(worktree, ".pairingbuddy", "human-guidance.json"), answered);

  const out = runEntryPoint(checkout, claude);

  const [first, second] = claude.calls();
  assert.ok(second, `the rerun started no session: ${out.stderr}${out.stdout}`);
  assert.equal(second.cwd, first.cwd, "the rerun runs in the same worktree");
  assert.equal(second.branch, "feat/unit", "the rerun goes on on the branch the session left");
  assert.equal(inWorktree("plan.md"), ticked, "the rerun keeps the worktree's ticked plan");
  assert.equal(inWorktree(".pairingbuddy", "human-guidance.json"), answered, "the rerun keeps the worktree's guidance");
  const worktrees = checkout.git("worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree "));
  assert.equal(worktrees.length, 2, "the repo has the main checkout and one worktree");
  const branches = checkout.git("branch", "--format=%(refname:short)").split("\n").sort();
  assert.deepEqual(branches, ["main", first.branch, "feat/unit"].sort(), "the rerun creates no branch");
});

test("a missing plan file is refused with no worktree and no session", () => {
  const checkout = makeCheckout();
  const claude = fakeClaude(checkout);

  const out = runEntryPoint(checkout, claude, { plan: "no-such-plan.md" });

  assert.notEqual(out.status, 0, `a missing plan exits non-zero: ${out.stderr}${out.stdout}`);
  assert.match(`${out.stderr}${out.stdout}`, /no-such-plan\.md/, "the refusal names the missing plan");
  assert.deepEqual(claude.calls(), [], "no session is started");
  const worktrees = checkout.git("worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree "));
  assert.deepEqual(worktrees, [`worktree ${checkout.dir}`], "no worktree is created");
  assert.equal(checkout.git("branch", "--format=%(refname:short)"), "main", "no branch is created");
});
