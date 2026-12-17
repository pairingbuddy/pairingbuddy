// Finds files a test run leaves in the repo checkout: a test that writes there needs a temp working folder.
import { execFileSync } from "node:child_process";

// Caches any run writes; every other new file in the checkout is a leak.
export const CACHES = ["node_modules", ".venv"];

// Every file under root that git does not track, ignored ones too, caches left out.
export function untrackedFiles(root) {
  const excludes = CACHES.map((cache) => `:(exclude,glob)**/${cache}/**`);
  const out = execFileSync("git", ["ls-files", "--others", "-z", "--", ".", ...excludes], { cwd: root, encoding: "utf8" });
  return new Set(out.split("\0").filter(Boolean));
}

export function leakedFiles(before, after) {
  return [...after].filter((path) => !before.has(path)).sort();
}
