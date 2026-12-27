// Whether a review finding still stands at a commit, judged before pb queues work for it (a follow-up unit). Cheap and
// deterministic: the symbols its reviewer declared it is about (a lens finding's `symbols`, kept on its print by
// rework-limits.mjs findingPrint), looked for with git grep at the commit. pb never guesses symbols from a finding's words
// (ARCHITECTURE.md, Progress rules: meaning is declared). Every declared symbol gone means it no longer stands; any one
// still there means it stands; none declared, or a git that cannot answer, is unclear, and the caller queues it all the
// same and says so. Live (Gap 15): a follow-up was queued for "Ledger schema drops routeBack" after a later round of its
// unit had removed routeBack everywhere.
import { spawnSync } from "node:child_process";
import { unitGitCwd } from "./unit-git-cwd.mjs";

const UNCLEAR = "pb could not tell whether it still stands";

// Whether one finding (a rework-limits.mjs print: { file, gist, symbols? }) stands: { stands: "yes" | "no" | "unclear",
// why }. look: { has(symbol) }, true, false, or null when git could not answer. A file alone is no evidence: one renamed
// or split keeps the finding standing.
export function findingStanding(print, look) {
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

// A look at root's git at ref: git grep for a symbol, as a whole word when it is one. It answers null when git cannot
// (a ref it does not know, no git).
export function gitLooker(root, ref) {
  const cwd = unitGitCwd(root);
  const git = (args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  const known = () => git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).status === 0;
  return {
    has(symbol) {
      const word = /^[A-Za-z_$][\w$]*$/.test(symbol) ? ["-w"] : [];
      const found = git(["grep", "-q", "-F", ...word, "-e", symbol, ref, "--"]).status;
      if (found === 0) return true;
      return found === 1 && known() ? false : null;
    },
  };
}
