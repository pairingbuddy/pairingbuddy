// Which pb is running: the commit its plugin folder is checked out at, else the version its plugin.json names, else null.
// A parked unit records the build it stopped on, so pb can tell when pb itself changed since (auto-route.mjs
// retryOnNewBuild) and take the unit up once more on its own before the human is asked. PB_BUILD overrides it, for tests.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PLUGIN_DIR = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

let known;

export function pbBuild(pluginDir = PLUGIN_DIR) {
  if (typeof process.env.PB_BUILD === "string" && process.env.PB_BUILD !== "") return process.env.PB_BUILD;
  if (known !== undefined && pluginDir === PLUGIN_DIR) return known;
  const build = commitOf(pluginDir) ?? versionOf(pluginDir);
  if (pluginDir === PLUGIN_DIR) known = build;
  return build;
}

// The plugin folder's own commit: a folder inside some other checkout is no build of pb's.
function commitOf(dir) {
  try {
    const [top, head] = execFileSync("git", ["rev-parse", "--show-toplevel", "HEAD"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n");
    return realpathSync(top) === realpathSync(dir) && head ? head : null;
  } catch {
    return null;
  }
}

function versionOf(dir) {
  try {
    const { version } = JSON.parse(readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf8"));
    return typeof version === "string" && version !== "" ? `v${version}` : null;
  } catch {
    return null;
  }
}
