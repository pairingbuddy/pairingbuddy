// Whether a review finding still stands at a commit, judged before pb queues work for it (a follow-up unit, a rework at its
// limit). Cheap and deterministic, from the tree at the commit (ARCHITECTURE.md, Progress rules 1 and 2): a finding whose
// file is gone no longer stands (live: a follow-up carried three findings on a test file its unit had deleted). Else the
// symbols its reviewer declared (a lens finding's `symbols`, kept on its print by rework-limits.mjs findingPrint), looked
// for with git grep: every one gone, it no longer stands; any one there, it stands; none declared, or a git that cannot
// answer, is unclear, and the caller queues it all the same and says so. pb never guesses symbols from a finding's words.
import { spawnSync } from "node:child_process";
import { unitGitCwd } from "./unit-git-cwd.mjs";

const UNCLEAR = "pb could not tell whether it still stands";

// Whether one finding (a rework-limits.mjs print: { file, gist, symbols? }) stands: { stands: "yes" | "no" | "unclear",
// why }. look: { holds(file), has(symbol) }, each true, false, or null when git could not answer.
export function findingStanding(print, look) {
  if (typeof print?.file === "string" && look.holds?.(print.file) === false) return { stands: "no", why: `${print.file} is gone` };
  const symbols = Array.isArray(print?.symbols) ? print.symbols : [];
  if (symbols.length > 0) {
    const answers = symbols.map((symbol) => look.has(symbol));
    if (answers.some((answer) => answer === true)) return { stands: "yes", why: `${symbols.filter((_, i) => answers[i] === true).join(", ")} is still there` };
    if (answers.every((answer) => answer === false)) return { stands: "no", why: `${symbols.join(", ")} ${symbols.length === 1 ? "is" : "are"} gone` };
    return { stands: "unclear", why: `${UNCLEAR}: git could not look for ${symbols.join(", ")}` };
  }
  return { stands: "unclear", why: `${UNCLEAR}: it names no symbol to look for` };
}

// The prints split by findingStanding: standing (those that stand or are unclear, which are still queued), and gone and
// unclear, each { print, why }.
export function standingSplit(prints, look) {
  const judged = (Array.isArray(prints) ? prints : []).map((print) => ({ print, ...findingStanding(print, look) }));
  return {
    standing: judged.filter(({ stands }) => stands !== "no").map(({ print }) => print),
    gone: judged.filter(({ stands }) => stands === "no").map(({ print, why }) => ({ print, why })),
    unclear: judged.filter(({ stands }) => stands === "unclear").map(({ print, why }) => ({ print, why })),
  };
}

// A look at root's git at ref: whether the tree holds a file (a path from root), and git grep for a symbol, as a whole word
// when it is one. Each answers null when git cannot (a ref it does not know, no git).
export function gitLooker(root, ref) {
  const git = (args) => spawnSync("git", args, { cwd: unitGitCwd(root), encoding: "utf8" });
  const answer = (status) => (status === 0 ? true : git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).status === 0 ? false : null);
  return {
    holds: (file) => answer(git(["cat-file", "-e", `${ref}:./${file}`]).status),
    has(symbol) {
      const found = git(["grep", "-q", "-F", ...(/^[A-Za-z_$][\w$]*$/.test(symbol) ? ["-w"] : []), "-e", symbol, ref, "--"]).status;
      return found > 1 ? null : answer(found);
    },
  };
}
