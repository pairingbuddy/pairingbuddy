// Spike u3 probe: replay root-aimed writes against the real gate (hooks/gate-boot.mjs) on the layout the u1/u2
// recordings show, which the tests in tests/js/root-write-gate.test.mjs do not build:
//   - root checkout holds only .pairingbuddy/run/unit.json (pb unit open), no ledger;
//   - the unit's worktree is a real linked worktree under <root>/worktrees/, holding the run's ledger (pb run open there).
// Free: no model is called. Scratch state lives in ./.probe-tmp and is removed at the end.
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const scratch = join(here, ".probe-tmp");
rmSync(scratch, { recursive: true, force: true });
mkdirSync(scratch, { recursive: true });
process.env.TMPDIR = scratch; // session pointers and fixtures stay in the working directory

const { runGate, fixture } = await import("../../../tests/js/gate-harness.mjs");
const { makeLedger } = await import("../../../tests/js/workflow-fixture.mjs");
const { writeLedger } = await import("../../../shared-node/ledger.mjs");

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=probe", "-c", "user.email=probe@example.invalid", ...args], { cwd, stdio: "pipe" });

const root = realpathSync(scratch) + "/repo";
mkdirSync(join(root, "src"), { recursive: true });
git(root, "init", "-q", "-b", "main");
writeFileSync(join(root, "src", "app.js"), "a\n");
writeFileSync(join(root, ".gitignore"), ".pairingbuddy/\nworktrees/\n");
git(root, "add", ".");
git(root, "commit", "-q", "-m", "init");
const worktree = join(root, "worktrees", "fix", "probe");
git(root, "worktree", "add", "-q", "-b", "fix/probe", worktree);
mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ branch: "fix/probe", worktree }));

const call = (cwd, tool_name, tool_input, extra = {}) => ({ ...fixture("pretooluse-workflow.json"), cwd, tool_name, tool_input, ...extra });
const target = join(root, "src", "app.js");

async function decide(label, payload) {
  const r = await runGate(payload);
  const out = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
  console.log(JSON.stringify({ label, decision: out?.permissionDecision ?? "allow (silent)", reason: out?.permissionDecisionReason?.slice(0, 240) ?? null, stderr: r.stderr.slice(0, 200) || undefined }));
}

console.log("# phase A: unit open, no run opened yet (root has unit.json only; S2 at t>17.1s, S6 at t>28.0s)");
await decide("A1 Write root src/app.js from root cwd", call(root, "Write", { file_path: target, content: "x\n" }));
await decide("A2 Edit root .gitignore from root cwd", call(root, "Edit", { file_path: join(root, ".gitignore"), old_string: "worktrees/", new_string: "w/" }));
await decide("A3 Bash redirect into root from root cwd", call(root, "Bash", { command: `echo x > ${target}` }));
await decide("A4 Write inside worktree from root cwd (control)", call(root, "Write", { file_path: join(worktree, "src", "app.js"), content: "x\n" }));

console.log("# phase B: run opened inside the worktree (ledger in worktree; S2 at t>35.9s)");
mkdirSync(join(worktree, ".pairingbuddy", "run", "task"), { recursive: true });
writeLedger(join(worktree, ".pairingbuddy", "run", "task", "ledger.json"), makeLedger());
await decide("B1 Write root src/app.js from worktree cwd", call(worktree, "Write", { file_path: target, content: "x\n" }));
await decide("B2 Subagent Write root src/app.js from worktree cwd", call(worktree, "Write", { file_path: target, content: "x\n" }, { agent_id: "agent-1", agent_type: "general-purpose" }));
await decide("B3 Bash tee into root from worktree cwd", call(worktree, "Bash", { command: `echo x | tee ${target}` }));
await decide("B4 Bash relative write ../../../src/app.js from worktree cwd", call(worktree, "Bash", { command: "echo x > ../../../src/app.js" }));
await decide("B4b Subagent Bash redirect into root from worktree cwd", call(worktree, "Bash", { command: `echo x > ${target}` }, { agent_id: "agent-1", agent_type: "general-purpose" }));
await decide("B5 Write inside worktree from worktree cwd (control)", call(worktree, "Write", { file_path: join(worktree, "src", "app.js"), content: "x\n" }));

const rootStatus = git(root, "status", "--porcelain").toString();
console.log(JSON.stringify({ rootStatusAfterProbe: rootStatus, note: "the gate only decides; the probe executes nothing, so the root stays clean by construction" }));
rmSync(scratch, { recursive: true, force: true });
