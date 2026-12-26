// Deterministic PR draft lint (Task 68a). Pure: lintDraft takes the defaults as a parameter; loadPrLintDefaults reads
// contracts/pr-lint.json for callers that have no defaults of their own. config (git-config pr.lint) extends the default
// lists and overrides the scalars; a value of the wrong type is refused with PrLintConfigRefused.
import { readFileSync } from "node:fs";

import { LEADING_KEY, branchIssueKey } from "./branch-key.mjs";

const DEFAULTS_URL = new URL("../contracts/pr-lint.json", import.meta.url);
const PATH_LINE = /^\s*[-*]\s+`?[\w.-]+(?:\/[\w.-]+)+`?\s*$/;
const LIST_KEYS = ["title_types", "attribution_patterns", "hype_words", "expiring_patterns", "expiring_marker_patterns", "ai_phrases"];
const SCALAR_KEYS = ["title_max_length", "budget_base_chars", "budget_chars_per_diff_line", "file_inventory_min_lines", "body_max_words"];

export class PrLintConfigRefused extends Error {}

export function loadPrLintDefaults() {
  return JSON.parse(readFileSync(DEFAULTS_URL, "utf8"));
}

function assertRegexList(key, list) {
  if (!key.endsWith("_patterns")) return;
  for (const source of list) {
    try {
      new RegExp(source, "u");
    } catch {
      throw new PrLintConfigRefused(`pr.lint.${key} has a pattern that is not a valid regular expression: ${source}`);
    }
  }
}

function mergedRules(defaults, config) {
  if (config === null || typeof config !== "object" || Array.isArray(config)) throw new PrLintConfigRefused("pr.lint must be an object");
  const rules = { ...defaults };
  for (const key of LIST_KEYS) {
    if (!(key in config)) continue;
    if (!Array.isArray(config[key]) || !config[key].every((item) => typeof item === "string")) throw new PrLintConfigRefused(`pr.lint.${key} must be an array of strings; it extends the default list`);
    assertRegexList(key, config[key]);
    rules[key] = [...new Set([...(defaults[key] ?? []), ...config[key]])];
  }
  for (const key of SCALAR_KEYS) {
    if (!(key in config)) continue;
    if (!Number.isInteger(config[key]) || config[key] < 0) throw new PrLintConfigRefused(`pr.lint.${key} must be a non-negative integer; it replaces the default`);
    rules[key] = config[key];
  }
  return rules;
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const MESSAGES = {
  "title-empty": "Write a title: one line that says what the pull request changes.",
  "body-empty": "Write the body: what changed, why, and how it was verified.",
  "title-form": "Rewrite the title to follow the repository's title template, with a listed type.",
  "title-length": "Shorten the title to the maximum length.",
  "title-key": "Use the key of the branch the pull request comes from in the title.",
  "size-budget": "Cut the body to fit the size budget; drop detail the diff already shows.",
  "word-count": "Cut the body to the word cap: keep what changed, why, how it was verified and what a reviewer must know; drop the rest.",
  attribution: "Remove this attribution or trailer line; the body carries no tool footer or git trailer.",
  hype: "Replace this word with a plain statement of the fact.",
  "ai-phrase": "Cut this stock phrase and state the fact directly.",
  "file-inventory": "Remove the list of file paths; describe the behaviour that changed instead.",
  "expiring-text": "Reword so it stays true after merge: state the fact, not the moment, task number or work state.",
};

const failure = (rule, text, line) => ({ rule, text, message: MESSAGES[rule], line });

function titleFormPattern(template, types) {
  const source = escapeRegex(template)
    .replace("\\{type\\}", "(?:" + types.map(escapeRegex).join("|") + ")")
    .replace("\\{summary\\}", ".+");
  return new RegExp(`^${source}$`);
}

const bodyLines = (body) => body.split("\n").map((text, index) => ({ text, line: index + 1 }));

function titleFailures(title, template, rules, branch) {
  if (title.trim() === "") return [failure("title-empty", title, null)];
  const failures = [];
  if (template && !titleFormPattern(template, rules.title_types).test(title)) failures.push(failure("title-form", title, null));
  if (title.length > rules.title_max_length) failures.push(failure("title-length", title, null));
  return [...failures, ...titleKeyFailures(title, branch)];
}

// A conventional type before the key, as in "feat: ABC-12: …" or "fix(core)!: ABC-12 …".
const TYPE_LEAD = /^[A-Za-z]+(?:\([^)]*\))?!?:\s*/;

// The key a title leads with (after any type) is the key of the branch the pull request comes from (branch-key.mjs).
function titleKeyFailures(title, branch) {
  const want = branchIssueKey(branch);
  const said = (title.match(LEADING_KEY) ?? title.replace(TYPE_LEAD, "").match(LEADING_KEY))?.[1];
  if (want === null || said === undefined || said === want) return [];
  return [{ ...failure("title-key", title, null), message: `Use ${want}, the key of the branch ${branch}, in place of ${said}: the title names the ticket of the branch it comes from.` }];
}

function budgetFailures(body, diffLines, rules) {
  const budget = rules.budget_base_chars + rules.budget_chars_per_diff_line * diffLines;
  return body.length > budget ? [failure("size-budget", `${body.length} chars exceeds ${budget}`, null)] : [];
}

function proseLines(lines) {
  let inFence = false;
  return lines.filter(({ text }) => {
    const trimmed = text.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      return false;
    }
    return !inFence && !trimmed.startsWith("|");
  });
}

function wordCountFailures(lines, cap) {
  const words = proseLines(lines).flatMap(({ text }) => text.split(/\s+/)).filter(Boolean).length;
  if (words <= cap) return [];
  const miss = failure("word-count", `${words} words exceeds ${cap}`, null);
  return [{ ...miss, message: `Cut at least ${words - cap} words: the body has ${words}, the cap is ${cap}. Aim 30 under it. ${miss.message}` }];
}

function attributionFailures(lines, patterns) {
  const regexes = patterns.map((source) => new RegExp(source, "iu"));
  return lines.filter(({ text }) => regexes.some((regex) => regex.test(text))).map(({ text, line }) => failure("attribution", text.trim(), line));
}

function phraseFailures(lines, phrases, rule) {
  const regexes = phrases.map((phrase) => new RegExp(`(?<!\\w)${escapeRegex(phrase)}(?!\\w)`, "gi"));
  return lines.flatMap(({ text, line }) => regexes.flatMap((regex) => [...text.matchAll(regex)].map((match) => failure(rule, match[0].toLowerCase(), line))));
}

function inventoryFailures(lines, minLines) {
  const paths = lines.filter(({ text }) => PATH_LINE.test(text));
  return paths.length >= minLines ? [failure("file-inventory", paths.map(({ text }) => text).join("\n"), paths[0].line)] : [];
}

function expiringFailures(lines, rules) {
  const regexes = [
    ...rules.expiring_patterns.map((source) => new RegExp(source, "giu")),
    ...rules.expiring_marker_patterns.map((source) => new RegExp(source, "gu")),
  ];
  return lines.flatMap(({ text, line }) => regexes.flatMap((regex) => [...text.matchAll(regex)].map((match) => failure("expiring-text", match[0], line))));
}

// branch: the branch the pull request comes from, whose issue key a key in the title must be.
export function lintDraft({ title, body, diffLines, titleTemplate, config = {}, defaults = loadPrLintDefaults(), branch = null }) {
  const rules = mergedRules(defaults, config);
  const lines = bodyLines(body);
  const failures = [
    ...titleFailures(title, titleTemplate, rules, branch),
    ...(body.trim() === "" ? [failure("body-empty", body, null)] : []),
    ...budgetFailures(body, diffLines, rules),
    ...wordCountFailures(lines, rules.body_max_words),
    ...attributionFailures(lines, rules.attribution_patterns),
    ...phraseFailures(lines, rules.hype_words, "hype"),
    ...phraseFailures(lines, rules.ai_phrases, "ai-phrase"),
    ...inventoryFailures(lines, rules.file_inventory_min_lines),
    ...expiringFailures(lines, rules),
  ];
  return { ok: failures.length === 0, failures };
}
