// A change is kept when it makes things strictly better (ARCHITECTURE.md, Progress rule 6): the failures it leaves are
// fewer than the ones before it, and none of them is new. Green stays the goal, so a change that leaves things green is
// always better; one that leaves them red but better is kept, and the next fix goes on from it. Pure: pb's checkpoint
// reads it for every step that keeps or rolls back an agent's change.
import { failed, runKey, suiteGreen } from "./baseline.mjs";
import { failureSignature } from "./failure-signature.mjs";

// The run's scope: the same check over the same files. Only the same scope can show a failure gone; a narrower run of a
// check never ran what it left out.
const scopeOf = (run) => `${runKey(run)}\u0000${(run.argv ?? []).join(" ")}`;

// What a failing run fails, at the finest grain its output allows: the tests it names, else the errors it reports, else
// the check itself as it failed (its normalised signature, so failing another way is a new failure). What the record's
// baseline excused (its preexisting rows) counts neither way.
function itemsOf(run, excused) {
  const named = [...(run.failures ?? []), ...(run.nested ?? [])];
  if (named.length > 0) return named.filter((line) => !(excused?.failures ?? []).includes(line) && !(excused?.nested ?? []).includes(line));
  if (excused?.broken === true) return [];
  if ((run.errors ?? []).length > 0) return [...run.errors];
  return [`failed ${failureSignature({ exitCodes: [run.exitCode], timedOut: run.timedOut === true, excerpt: run.excerpt })}`];
}

// The record's failing runs as { key, scope, items }, in run order; a run failing nothing that counts is left out.
export function failingItems(record) {
  const excused = new Map((record?.preexisting ?? []).map((row) => [row.runner, row]));
  return (record?.runs ?? []).filter(failed).map((run) => ({ key: runKey(run), scope: scopeOf(run), items: itemsOf(run, excused.get(runKey(run))) })).filter(({ items }) => items.length > 0);
}

// Whether after is strictly better than before: { better, gone, added }. added: what fails after that failed under no run
// of the same check before; gone: what failed before in a scope after ran again and fails no longer. With nothing known
// before (null), only green is better.
export function strictlyBetter(before, after) {
  const now = failingItems(after);
  const then = before === null || before === undefined ? [] : failingItems(before);
  const byKey = new Map();
  for (const { key, items } of then) byKey.set(key, new Set([...(byKey.get(key) ?? []), ...items]));
  const added = now.flatMap(({ key, items }) => items.filter((item) => !byKey.get(key)?.has(item)));
  const ranAgain = new Set((after?.runs ?? []).map(scopeOf));
  const left = new Set(now.flatMap(({ scope, items }) => items.map((item) => `${scope}\u0000${item}`)));
  const gone = [...new Set(then.filter(({ scope }) => ranAgain.has(scope)).flatMap(({ scope, items }) => items.filter((item) => !left.has(`${scope}\u0000${item}`))))];
  const better = suiteGreen(after) || (before !== null && before !== undefined && added.length === 0 && gone.length > 0);
  return { better, gone, added };
}
