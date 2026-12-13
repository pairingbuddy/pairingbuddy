// Guarantee 1: nothing is pushed or posted that the human did not see and approve, and pb publish is the only route.
// No text pb hands a session or an agent (skills, agents, commands, scripts, hooks, stage sources) may tell it to push,
// open or change a pull request, comment, or post anywhere itself. A line that names such a command must forbid it, deny
// it, or hand it to the human as a ! command.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const FOLDERS = ["skills", "agents", "commands", "scripts", "hooks", "workflows-src"];
const TEXT = /\.(md|mjs|js|sh|json|ya?ml|txt)$/;

// A command that pushes or posts outside the repo.
const OUTWARD = /\bgit\s+push\b|\bgh\s+(?:pr\s+(?:create|comment|review|edit|merge|ready|close|reopen)|issue\s+(?:create|comment|edit|close)|api\b[^\n`]*(?:-X\s*(?:POST|PUT|PATCH|DELETE)|--method[ =](?:POST|PUT|PATCH|DELETE)|\s-[fF]\s)|gist\s+create|release\s+create)/;
// Words that make the line a prohibition, a denial, or a hand-off to the human.
const FORBIDS = /\b(?:never|not|no|don't|denied|denies|deny|refuses?|forbid\w*|only route|instead of)\b|!\s*`|`!\s/i;

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules") return [];
    return statSync(path).isDirectory() ? filesUnder(path) : TEXT.test(name) ? [path] : [];
  });
}

// Each sentence or clause on its own (split at ". ", ";" and line ends), so a prohibition elsewhere in a long paragraph
// line cannot cover an instruction beside it.
export function outwardInstructions(text) {
  return text.split("\n").flatMap((line, i) => line.split(/(?<=\.)\s+(?=[A-Z0-9`])|;\s*/).map((clause) => ({ line: i + 1, text: clause })))
    .filter(({ text: clause }) => OUTWARD.test(clause) && !FORBIDS.test(clause));
}

test("the checker flags a bare instruction to push and lets a prohibition through", () => {
  assert.equal(outwardInstructions("1. Push the current branch to remote with `git push`").length, 1);
  assert.equal(outwardInstructions("Then change its base yourself (`gh pr edit --base`).").length, 1);
  assert.equal(outwardInstructions("Post it with gh pr comment 3 --body x").length, 1);
  assert.equal(outwardInstructions("never run `git push` or `gh pr create` yourself").length, 0);
  assert.equal(outwardInstructions("show the human `! gh pr edit 3 --base main`").length, 0);
  assert.equal(outwardInstructions("pb does not retarget a PR; change its base yourself (`gh pr edit --base`).").length, 1);
});

test("no skill, agent, command, script, hook or stage text tells anyone to push or post outside pb publish", () => {
  const found = FOLDERS.flatMap((folder) => filesUnder(join(ROOT, folder)))
    .flatMap((file) => outwardInstructions(readFileSync(file, "utf8")).map(({ line, text }) => `${relative(ROOT, file)}:${line}: ${text.trim().slice(0, 160)}`));
  assert.deepEqual(found, [], `instructions to push or post outside pb publish:\n${found.join("\n")}`);
});
