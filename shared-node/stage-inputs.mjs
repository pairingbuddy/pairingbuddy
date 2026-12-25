// What feeds a stage, read as fingerprints (shared-node/futile-rerun.mjs INPUT_PARTS): the run's task text, HEAD, the
// working tree's changes, what git ignores (installed packages, builds), pb's build, the config files and the human's guidance. A stage's start records them, and a stop
// is judged against them. A part that does not read is null, which is never judged futile.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { withoutFailing } from "./handoffs.mjs";
import { pbBuild } from "./pb-build.mjs";
import { configFileOf } from "./plan-store.mjs";
import { readReady } from "./ready-stamp.mjs";
import { unitGitCwd } from "./unit-git-cwd.mjs";

const CONFIG_FILES = ["test-config.json", "git-config.json", "doc-config.json"];
const GUIDANCE_FILE = "human-guidance.json";

const hash = (text) => createHash("sha256").update(text).digest("hex");

const git = (root, args) => execFileSync("git", args, { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });

function fileText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

const filesHash = (root, names) => hash(names.map((name) => `${name}\0${fileText(configFileOf(root, name))}`).join("\0"));

// task: the run's task text (ledger.task), fingerprinted as every stage reads it (without the failing tests, handed apart):
// an answer written into it (task-decision.mjs) is a change.
// Returns { task, head, tree, build, config, guidance }.
export function readStageInputs(root, task) {
  let head = null;
  let tree = null;
  let env = null;
  try {
    head = git(root, ["rev-parse", "HEAD"]).trim() || null;
    // pb's own state is read on its own (config, guidance), and the run's records under it move with every step.
    const code = ["--", ".", ":(exclude).pairingbuddy"];
    tree = hash(`${git(root, ["status", "--porcelain=v1", "--untracked-files=all", ...code])}\0${git(root, ["diff", "HEAD", "--binary", ...code])}`);
    // The environment: what git ignores, by name, a whole ignored folder as one (installed packages, a build's output), and
    // when pb last ran the setup (ready-stamp.mjs): a reinstall keeps every name, yet it is a change.
    const ignored = git(root, ["status", "--porcelain=v1", "--ignored", ...code]).split("\n").filter((line) => line.startsWith("!! ")).join("\n");
    const setupAt = readReady(root)?.setupAt;
    env = hash(typeof setupAt === "string" ? `${ignored}\0setup ${setupAt}` : ignored);
  } catch {
    [head, tree, env] = [head, null, null];
  }
  return { task: hash(withoutFailing(task)), head, tree, env, build: pbBuild(), config: filesHash(root, CONFIG_FILES), guidance: filesHash(root, [GUIDANCE_FILE]) };
}
