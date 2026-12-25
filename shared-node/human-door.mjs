// One door for the human: everything pb waits on them for is an item /pb-questions offers as plain choices, with what it
// does and why, and picking one runs the pb human verb. pb's messages name the door ("I did it" in /pb-questions), never
// the raw `!… pb human …` line, which stays on the record and in the report as the fallback. Pure, with no imports but
// the pure queue reader, so the mod can load it.
import { pbConfigChanges, proposalsOf } from "./human-queue.mjs";

export const DOOR = "/pb-questions";

const capitalized = (word) => word.charAt(0).toUpperCase() + word.slice(1).replaceAll("-", " ");

// A plan task as a choice names it: by its number, else by its title.
const taskWord = (which) => (/^\d+[a-z]?$/i.test(which) ? `task ${which}` : which);

// The pb human verbs the door offers, each with the kind it is filed under and the label its choice reads as (or made from
// the verb's words). The first pattern the verb's words match wins; any other verb reads as its own words.
const CHOICES = [
  [/^approve\b/, "gate", "Approve"],
  [/^config keep\b/, "config", "Keep it"],
  [/^config reverse\b/, "config", "Reverse it"],
  [/^base create\b/, "base", "Create the base"],
  [/^base update\b/, "base", "Update the base"],
  [/^base land\b/, "base", "Land the base"],
  [/^take-base$/, "base", "Take the base in"],
  [/^task done /, "task", (argv) => `I did ${taskWord(argv[2])}`],
  [/^task skip /, "task", (argv) => `Skip ${taskWord(argv[2])}`],
  [/^reopen\b/, "task", "Reopen the unit"],
  [/^cut-test\b/, "cut-test", "Cut the test"],
  [/^parked \S+ \S+/, "parked", (argv) => capitalized(argv[2])],
  [/^accept\b/, "accept", "Accept"],
  [/^adopt --force\b/, "adopt", "Adopt the run anyway"],
  [/^adopt\b/, "adopt", "Adopt the run"],
  [/^leak allow\b/, "leak", "Allow all"],
  [/^leak refuse$/, "leak", "Refuse"],
  [/^allow-folder add\b/, "folder", "Allow the folder"],
  [/^resume$/, "resume", "Resume"],
  [/^ready all$/, "ready", "Mark all ready"],
];

// The one map: a pb human verb's words (argv after "human") to the choice the door offers for it, { kind, label, argv }.
export function doorChoice(argv) {
  const words = argv.join(" ");
  const found = CHOICES.find(([pattern]) => pattern.test(words));
  if (found === undefined) return { kind: argv[0] ?? "other", label: capitalized(words), argv };
  const [, kind, label] = found;
  return { kind, label: typeof label === "function" ? label(argv) : label, argv };
}

// The words pb's messages say in place of the raw line: the choice to pick, and where. A verb a hook can name with no wait
// kept for the door (an accept, an adopt) also says the words that run it straight away.
const STARTED = new Set(["accept", "adopt", "adopt --force"]);
export const doorLine = (label, argv = []) => `"${label}" in ${DOOR}${STARTED.has(argv.join(" ")) ? ` (or type ${DOOR} ${argv.join(" ")})` : ""}`;

// A line pb built with shellWord, back into its words: plain words split on spaces, quoted ones unquoted.
export function shellSplit(text) {
  const words = [];
  for (const [, quoted, plain] of String(text).matchAll(/'((?:[^']|'\\'')*)'|(\S+)/g)) words.push(quoted !== undefined ? quoted.replaceAll("'\\''", "'") : plain);
  return words;
}

// The words after "human" in a typed pb line, or null when it is no pb human line.
export function humanArgv(line) {
  const words = /(?:^|\s|!)(?:\S*\/)?pb(?:\.mjs)?'?\s+human\s+(.+)$/.exec(String(line).trim())?.[1];
  return words === undefined ? null : shellSplit(words);
}

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const keyOf = (argv) => argv.join("\u0000");

// Every item the door offers beyond the questions and the parked units, in the order it asks them: the config changes pb
// made, for the end review, the run's gate approval, then what a kept refusal handed the human. Each { kind, summary, choices: [{ label,
// argv }], typed? }: typed is the verb words typed in the dialog's own free-text choice go after (a gate's redo).
// unit: the queue's record; ledger: the run's; refusal: run/human-wait.json, whose actions are { label, argv }; drafts: the
// draft pull requests pb opened under auto (run/drafts.json), offered last as the one approval that marks them all ready.
export function doorItems({ unit, ledger, refusal, drafts = [] } = {}) {
  const groups = new Map(proposalsOf(unit).map(({ n, file, key }) => [n, groupOf(file, key)]));
  const items = pbConfigChanges(unit).map(({ n, summary }) => ({ kind: "config", n, group: groups.get(n), summary: `pb changed the config: ${summary}`, choices: [doorChoice(["config", "keep", String(n)]), doorChoice(["config", "reverse", String(n)])] }));
  const gate = ledger?.needsHuman?.gate;
  // Only a gate's own question is an approval: a wait (the go-on question after a stop, a line only the human types) is not.
  if (typeof gate === "string" && gate.startsWith("G:") && !ledger.needsHuman.wait && !ledger?.stop) items.push({ kind: "gate", summary: `${gate}: ${oneLine(ledger.needsHuman.reason)}`, choices: [doorChoice(["approve", gate])], typed: ["approve", gate] });
  // A gate the human answered stop at holds the run until they approve it after all.
  const stopped = ledger?.needsHuman ? [] : Object.entries(ledger?.gates ?? {}).filter(([, record]) => record?.answer === "stop" && ["human", "human-cli"].includes(record?.source));
  for (const [name] of stopped) items.push({ kind: "gate", summary: `${name}: you answered stop, so the run stays stopped until you approve it`, choices: [doorChoice(["approve", name])] });
  const seen = new Set(items.flatMap(({ choices }) => choices.map(({ argv }) => keyOf(argv))));
  const actions = (Array.isArray(refusal?.actions) ? refusal.actions : []).filter((action) => Array.isArray(action?.argv) && !seen.has(keyOf(action.argv)));
  // One item per action, so steps in turn ("do it, then accept") and alternatives alike are each picked or skipped.
  return [...items, ...actions.map(({ argv }) => ({ kind: doorChoice(argv).kind, summary: oneLine(refusal.message), choices: [doorChoice(argv)] })), ...readyItem(drafts)];
}

// A config change's kind: its file and its key path but the last part ("test-config.json › runners.*"), or the whole key
// when it has one part.
function groupOf(file, key) {
  const parts = String(key ?? "").split(".");
  return `${file} › ${parts.length > 1 ? `${parts.slice(0, -1).join(".")}.*` : parts[0]}`;
}

// The config changes among items offered together when two or more wait (live: nine new runners.<id> entries, each asked
// on its own with the same "Keep it"): all: keeps every one; kind: keeps every one of the kind the most share, when two or
// more share it and they are not all of them, else null. Null when fewer than two wait. Each keep is still recorded per
// change, so the end review lists each. Only config changes: a gate, a parked unit or a kept refusal is a decision of its own.
export function configBatch(items) {
  const configs = items.filter(({ kind }) => kind === "config");
  if (configs.length < 2) return null;
  const keep = (some) => ["config", "keep", ...some.map(({ n }) => String(n))];
  const counts = new Map();
  for (const { group } of configs) counts.set(group, (counts.get(group) ?? 0) + 1);
  const [group, count] = [...counts].reduce((most, entry) => (entry[1] > most[1] ? entry : most));
  const kind = count >= 2 && count < configs.length ? { label: `Keep all ${count} of this kind`, argv: keep(configs.filter((item) => item.group === group)), group } : null;
  return { all: { label: `Keep all ${configs.length}`, argv: keep(configs) }, kind };
}

// The drafts as one item: Mark all ready, or words typed as "<unit>: what to change", which rework that unit first.
const LISTED_DRAFTS = 5;
function readyItem(drafts) {
  if (!Array.isArray(drafts) || drafts.length === 0) return [];
  const names = drafts.slice(0, LISTED_DRAFTS).map(({ unit, rework }) => (typeof rework === "string" ? `${unit} (rework asked)` : unit));
  const more = drafts.length > LISTED_DRAFTS ? ` and ${drafts.length - LISTED_DRAFTS} more` : "";
  const summary = `${drafts.length} draft pull ${drafts.length === 1 ? "request is" : "requests are"} open on GitHub with what pb decided in each body: ${names.join(", ")}${more}. Mark all ready marks them ready for review, parents first. To reverse a decision first, type "<unit>: what to change".`;
  return [{ kind: "ready", summary, choices: [doorChoice(["ready", "all"])], typed: ["ready", "rework"] }];
}

// What /pb-questions <words> runs straight away, for what the human starts themselves rather than answers: a task they
// did or hold, a run to take over, an edit to accept, a folder to allow. The verb's words, or null when they are none of these.
const DIRECT = [
  [/^done\s+(\S+)$/, ([n]) => ["task", "done", n]],
  [/^skip\s+(\S+)\s+(.+)$/, ([n, why]) => ["task", "skip", n, why]],
  [/^(accept|adopt|adopt --force)$/, ([words]) => words.split(" ")],
  [/^allow\s+(.+)$/, ([folder]) => ["allow-folder", "add", folder]],
];
export function directArgv(words) {
  const text = oneLine(words);
  for (const [pattern, argv] of DIRECT) {
    const found = pattern.exec(text);
    if (found) return argv(found.slice(1));
  }
  return null;
}

// The kinds /pb-questions <word> jumps to.
export const DOOR_KINDS = ["config", "gate", "base", "task", "cut-test", "accept", "adopt", "leak", "ready"];
