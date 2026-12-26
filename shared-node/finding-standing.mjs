// Whether a review finding still stands at a commit, judged before pb queues work for it (a follow-up unit). Cheap and
// deterministic: the symbols or the code the finding names (backticked code, a camelCase or snake_case name), looked
// for with git grep at the commit. Every named symbol gone means it no longer stands; any one still there means it
// stands; nothing to look for, or a git that cannot answer, is unclear,
// and the caller queues it all the same and says so. Live (Gap 15): a follow-up was queued for "Ledger schema drops
// routeBack" after a later round of its unit had removed routeBack everywhere.
import { spawnSync } from "node:child_process";
import { unitGitCwd } from "./unit-git-cwd.mjs";

const BACKTICKED = /`([^`\n]+)`/g;
// A path or a file name with its lines (src/a.mjs:3-5, ledger.schema.json): what it names is a place, not a symbol.
const PLACE_WORD = /[\w@.~+-]*\/[\w@.~+/-]*|[\w@~+-]+(?:\.[\w-]+)+(?::\d+(?:\s*[-–]\s*\d+)?)?/g;
const IDENTIFIER = /[A-Za-z_$][\w$]*/g;
const CODE_LIKE = (word) => /[a-z0-9][A-Z]/.test(word) || /[A-Za-z0-9]_[A-Za-z0-9]/.test(word);

// The symbols a finding's text names, in the order it names them, each once.
export function namedSymbols(text) {
  const said = String(text ?? "");
  const quoted = [...said.matchAll(BACKTICKED)].map(([, code]) => code.trim()).filter((code) => code !== "");
  const rest = said.replace(BACKTICKED, " ").replace(PLACE_WORD, " ");
  const names = (rest.match(IDENTIFIER) ?? []).filter(CODE_LIKE);
  return [...new Set([...quoted, ...names])];
}

const UNCLEAR = "pb could not tell whether it still stands";

// Whether one finding (a rework-limits.mjs print: { file, gist }) stands: { stands: "yes" | "no" | "unclear", why }.
// look: { has(symbol) }, true, false, or null when git could not answer. A file alone is no evidence: one renamed or
// split keeps the finding standing.
export function findingStanding(print, look) {
  const symbols = namedSymbols(print?.gist);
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
