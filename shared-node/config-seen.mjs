// The last test-config.json a run read as good, kept so an ask about a changed file can show what changed: the file is
// often untracked (.pairingbuddy/ is pb's state), and the run pins only its hash. It lives in the run folder, so it goes
// with a parked unit's run. Node built-ins only.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { lineDiff } from "./ask-evidence.mjs";

export const SEEN_FILE = "config-seen.json";
const seenPath = (root) => join(root, ".pairingbuddy", "run", SEEN_FILE);
const configPath = (root) => join(root, ".pairingbuddy", "test-config.json");

// Keeps bytes as the last good copy. With no run folder there is no run to keep it for; a copy that is the same is kept as is.
export function keepConfigSeen(root, bytes) {
  try {
    if (!existsSync(join(root, ".pairingbuddy", "run"))) return;
    const text = bytes.toString("utf8");
    const path = seenPath(root);
    if (existsSync(path) && JSON.parse(readFileSync(path, "utf8")).text === text) return;
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify({ text })}\n`);
    renameSync(temp, path);
  } catch {
    // A copy that cannot be kept only leaves a later ask without its diff.
  }
}

// What changed in test-config.json, for a refusal about it (message names the file): git's diff of the file when it shows
// one (git(args) runs git in root, null when it says nothing), else the file against the last good copy. Null when the
// refusal is about something else or nothing shows a change.
export function configDiff(root, message, git) {
  if (!String(message ?? "").includes("test-config.json")) return null;
  const file = join(".pairingbuddy", "test-config.json");
  const shown = git(["diff", "--no-color", "HEAD", "--", file]);
  if (shown) return shown.slice(0, 4000);
  try {
    const seen = JSON.parse(readFileSync(seenPath(root), "utf8")).text;
    const diff = lineDiff(seen, readFileSync(configPath(root), "utf8"));
    return diff === "" ? null : diff.slice(0, 4000);
  } catch {
    return null;
  }
}
